require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('./db');

const app = express();

// ── MIDDLEWARE ────────────────────────────────────────────────────────────────
app.use(cors({
  origin: [
    process.env.FRONTEND_URL,
    'http://localhost:3000',
    'http://localhost:5173',
    /\.vercel\.app$/,
    /\.netlify\.app$/,
  ],
  credentials: true,
}));
app.use(express.json());

// ── AUTH MIDDLEWARE ───────────────────────────────────────────────────────────
function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Нет токена' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Токен недействителен' });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Только для администраторов' });
  next();
}

// ── HEALTH CHECK ──────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'АРГУС LMS API', time: new Date() });
});

// ═════════════════════════════════════════════════════════════════════════════
// AUTH
// ═════════════════════════════════════════════════════════════════════════════

// Вход
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email и пароль обязательны' });

    const result = await pool.query(
      'SELECT * FROM users WHERE email = $1 AND active = true', [email.toLowerCase()]
    );
    const user = result.rows[0];
    if (!user) return res.status(401).json({ error: 'Неверный email или пароль' });

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(401).json({ error: 'Неверный email или пароль' });

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, name: user.name },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN }
    );

    res.json({
      token,
      user: {
        id: user.id, name: user.name, email: user.email,
        role: user.role, org: user.org, avatar: user.avatar, joined: user.joined
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// Текущий пользователь
app.get('/api/auth/me', auth, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id,name,email,role,org,avatar,joined FROM users WHERE id=$1', [req.user.id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ═════════════════════════════════════════════════════════════════════════════
// ПОЛЬЗОВАТЕЛИ
// ═════════════════════════════════════════════════════════════════════════════

// Список пользователей (admin)
app.get('/api/users', auth, adminOnly, async (req, res) => {
  try {
    const { role } = req.query;
    let query = 'SELECT id,name,email,role,org,avatar,joined,active FROM users';
    const params = [];
    if (role && role !== 'all') {
      query += ' WHERE role=$1';
      params.push(role);
    }
    query += ' ORDER BY joined DESC';
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// Создать пользователя (admin)
app.post('/api/users', auth, adminOnly, async (req, res) => {
  try {
    const { name, email, password, role, org } = req.body;
    const avatar = name.split(' ').map(p => p[0]).join('').toUpperCase().slice(0, 2);
    const hashed = await bcrypt.hash(password, 10);
    const result = await pool.query(`
      INSERT INTO users (name,email,password,role,org,avatar)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,name,email,role,org,avatar,joined
    `, [name, email.toLowerCase(), hashed, role, org, avatar]);
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Email уже существует' });
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ═════════════════════════════════════════════════════════════════════════════
// КУРСЫ
// ═════════════════════════════════════════════════════════════════════════════

// Список курсов
app.get('/api/courses', auth, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT c.*,
        (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id) as lesson_count
      FROM courses c
      WHERE c.active = true AND $1 = ANY(c.audience)
      ORDER BY c.created_at ASC
    `, [req.user.role]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// Один курс с уроками
app.get('/api/courses/:id', auth, async (req, res) => {
  try {
    const course = await pool.query('SELECT * FROM courses WHERE id=$1', [req.params.id]);
    if (!course.rows[0]) return res.status(404).json({ error: 'Курс не найден' });

    const lessons = await pool.query(
      'SELECT * FROM lessons WHERE course_id=$1 ORDER BY sort_order', [req.params.id]
    );
    res.json({ ...course.rows[0], lessons: lessons.rows });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// Создать курс (admin)
app.post('/api/courses', auth, adminOnly, async (req, res) => {
  try {
    const { title, category, icon, color, duration, description, audience, lessons } = req.body;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cRes = await client.query(`
        INSERT INTO courses (title,category,icon,color,duration,description,audience,created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
      `, [title, category, icon||'📄', color||'#E8D5D5', duration, description, audience, req.user.id]);
      const courseId = cRes.rows[0].id;

      if (lessons && lessons.length) {
        for (let i = 0; i < lessons.length; i++) {
          await client.query(`
            INSERT INTO lessons (course_id,title,content,sort_order) VALUES ($1,$2,$3,$4)
          `, [courseId, lessons[i].title, lessons[i].content, i]);
        }
      }
      await client.query('COMMIT');
      res.json(cRes.rows[0]);
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ═════════════════════════════════════════════════════════════════════════════
// ПРОГРЕСС
// ═════════════════════════════════════════════════════════════════════════════

// Прогресс пользователя по всем курсам
app.get('/api/progress', auth, async (req, res) => {
  try {
    const userId = req.query.userId && req.user.role === 'admin' ? req.query.userId : req.user.id;
    const result = await pool.query(
      'SELECT * FROM user_progress WHERE user_id=$1', [userId]
    );
    const map = {};
    result.rows.forEach(r => { map[r.course_id] = r; });
    res.json(map);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// Отметить урок пройденным
app.post('/api/progress/lesson', auth, async (req, res) => {
  try {
    const { courseId, lessonId } = req.body;
    const userId = req.user.id;

    // Получаем общее кол-во уроков
    const total = await pool.query(
      'SELECT COUNT(*) FROM lessons WHERE course_id=$1', [courseId]
    );
    const totalCount = parseInt(total.rows[0].count);

    // Upsert прогресса
    const existing = await pool.query(
      'SELECT * FROM user_progress WHERE user_id=$1 AND course_id=$2', [userId, courseId]
    );

    if (existing.rows.length === 0) {
      await pool.query(`
        INSERT INTO user_progress (user_id,course_id,completed_lessons,lessons_done,total_lessons)
        VALUES ($1,$2,$3,1,$4)
      `, [userId, courseId, [lessonId], totalCount]);
    } else {
      const prog = existing.rows[0];
      const completed = prog.completed_lessons || [];
      if (!completed.includes(lessonId)) {
        completed.push(lessonId);
        await pool.query(`
          UPDATE user_progress
          SET completed_lessons=$1, lessons_done=$2, total_lessons=$3, updated_at=NOW()
          WHERE user_id=$4 AND course_id=$5
        `, [completed, completed.length, totalCount, userId, courseId]);
      }
    }

    const updated = await pool.query(
      'SELECT * FROM user_progress WHERE user_id=$1 AND course_id=$2', [userId, courseId]
    );
    res.json(updated.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ═════════════════════════════════════════════════════════════════════════════
// ТЕСТЫ
// ═════════════════════════════════════════════════════════════════════════════

// Список тестов
app.get('/api/tests', auth, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT t.*, c.title as course_title, c.icon as course_icon, c.audience
      FROM tests t
      JOIN courses c ON c.id = t.course_id
      WHERE $1 = ANY(c.audience)
      ORDER BY t.created_at
    `, [req.user.role]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// Тест с вопросами
app.get('/api/tests/:courseId', auth, async (req, res) => {
  try {
    const test = await pool.query(
      'SELECT * FROM tests WHERE course_id=$1', [req.params.courseId]
    );
    if (!test.rows[0]) return res.status(404).json({ error: 'Тест не найден' });

    const questions = await pool.query(
      'SELECT * FROM questions WHERE test_id=$1 ORDER BY sort_order', [test.rows[0].id]
    );
    res.json({ ...test.rows[0], questions: questions.rows });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// Сдать тест
app.post('/api/tests/:courseId/submit', auth, async (req, res) => {
  try {
    const { answers } = req.body; // { questionId: answerIndex }
    const userId = req.user.id;
    const courseId = req.params.courseId;

    const test = await pool.query('SELECT * FROM tests WHERE course_id=$1', [courseId]);
    if (!test.rows[0]) return res.status(404).json({ error: 'Тест не найден' });
    const testData = test.rows[0];

    const questions = await pool.query(
      'SELECT * FROM questions WHERE test_id=$1', [testData.id]
    );

    let correct = 0;
    questions.rows.forEach(q => {
      if (answers[q.id] === q.correct_index) correct++;
    });

    const score = Math.round((correct / questions.rows.length) * 100);
    const passed = score >= testData.passing_score;

    // Обновляем прогресс
    await pool.query(`
      INSERT INTO user_progress (user_id,course_id,test_score,test_passed,test_taken_at,total_lessons)
      VALUES ($1,$2,$3,$4,NOW(),0)
      ON CONFLICT (user_id,course_id) DO UPDATE
      SET test_score=$3, test_passed=$4, test_taken_at=NOW(), updated_at=NOW()
    `, [userId, courseId, score, passed]);

    // Выдаём сертификат если прошёл
    let certificate = null;
    if (passed) {
      const cert = await pool.query(
        'SELECT * FROM certificates WHERE test_id=$1', [testData.id]
      );
      if (cert.rows[0]) {
        await pool.query(`
          INSERT INTO user_certificates (user_id,certificate_id)
          VALUES ($1,$2) ON CONFLICT DO NOTHING
        `, [userId, cert.rows[0].id]);
        certificate = cert.rows[0];
      }
    }

    res.json({
      score, passed, correct,
      total: questions.rows.length,
      passing_score: testData.passing_score,
      certificate
    });
  } catch (err) {
    console.error('Submit test error:', err);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ═════════════════════════════════════════════════════════════════════════════
// СЕРТИФИКАТЫ
// ═════════════════════════════════════════════════════════════════════════════

app.get('/api/certificates', auth, async (req, res) => {
  try {
    const userId = req.user.id;
    // Все сертификаты
    const all = await pool.query('SELECT * FROM certificates');
    // Полученные пользователем
    const earned = await pool.query(
      'SELECT certificate_id, issued_at FROM user_certificates WHERE user_id=$1', [userId]
    );
    const earnedMap = {};
    earned.rows.forEach(r => { earnedMap[r.certificate_id] = r.issued_at; });

    const result = all.rows.map(c => ({
      ...c,
      earned: !!earnedMap[c.id],
      issued_at: earnedMap[c.id] || null
    }));
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ═════════════════════════════════════════════════════════════════════════════
// АНАЛИТИКА (admin)
// ═════════════════════════════════════════════════════════════════════════════

app.get('/api/analytics', auth, adminOnly, async (req, res) => {
  try {
    const [users, courses, certs, progress] = await Promise.all([
      pool.query('SELECT COUNT(*) as total, role FROM users GROUP BY role'),
      pool.query('SELECT COUNT(*) as total FROM courses WHERE active=true'),
      pool.query('SELECT COUNT(*) as total FROM user_certificates'),
      pool.query(`
        SELECT c.id, c.title, c.icon,
          COUNT(DISTINCT up.user_id) as started,
          COUNT(DISTINCT CASE WHEN up.test_passed THEN up.user_id END) as passed,
          COALESCE(AVG(up.test_score),0)::integer as avg_score
        FROM courses c
        LEFT JOIN user_progress up ON up.course_id = c.id
        GROUP BY c.id, c.title, c.icon
        ORDER BY c.created_at
      `)
    ]);

    const roleMap = {};
    users.rows.forEach(r => { roleMap[r.role] = parseInt(r.total); });

    res.json({
      users: {
        total: users.rows.reduce((s, r) => s + parseInt(r.total), 0),
        staff: roleMap.staff || 0,
        dealer: roleMap.dealer || 0,
        admin: roleMap.admin || 0,
      },
      courses: parseInt(courses.rows[0].total),
      certificates: parseInt(certs.rows[0].total),
      courseStats: progress.rows
    });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ── ЗАПУСК ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 АРГУС LMS API запущен на порту ${PORT}`);
  console.log(`   Health check: http://localhost:${PORT}/health`);
});

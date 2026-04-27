require('dotenv').config();
const pool = require('./db');
const bcrypt = require('bcryptjs');

async function migrate() {
  const client = await pool.connect();
  try {
    console.log('🚀 Начинаем миграцию базы данных АРГУС LMS...');
    await client.query('BEGIN');

    // ── ТАБЛИЦЫ ──────────────────────────────────────────────────────────────

    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(20) NOT NULL DEFAULT 'staff' CHECK (role IN ('admin','staff','dealer')),
        org VARCHAR(255) DEFAULT 'argusrus.ru',
        avatar VARCHAR(10),
        joined DATE DEFAULT CURRENT_DATE,
        active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
    `);
    console.log('✓ Таблица users');

    await client.query(`
      CREATE TABLE IF NOT EXISTS courses (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title VARCHAR(500) NOT NULL,
        category VARCHAR(100),
        icon VARCHAR(10) DEFAULT '📄',
        color VARCHAR(20) DEFAULT '#E8D5D5',
        duration VARCHAR(50),
        description TEXT,
        audience TEXT[] DEFAULT ARRAY['staff','dealer','admin'],
        active BOOLEAN DEFAULT true,
        created_by UUID REFERENCES users(id),
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
    `);
    console.log('✓ Таблица courses');

    await client.query(`
      CREATE TABLE IF NOT EXISTS lessons (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        title VARCHAR(500) NOT NULL,
        content TEXT,
        type VARCHAR(20) DEFAULT 'text',
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);
    console.log('✓ Таблица lessons');

    await client.query(`
      CREATE TABLE IF NOT EXISTS tests (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        title VARCHAR(500) NOT NULL,
        passing_score INTEGER DEFAULT 75,
        time_limit INTEGER DEFAULT 30,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);
    console.log('✓ Таблица tests');

    await client.query(`
      CREATE TABLE IF NOT EXISTS questions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        test_id UUID NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        options TEXT[] NOT NULL,
        correct_index INTEGER NOT NULL,
        sort_order INTEGER DEFAULT 0
      );
    `);
    console.log('✓ Таблица questions');

    await client.query(`
      CREATE TABLE IF NOT EXISTS certificates (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title VARCHAR(500) NOT NULL,
        course_id UUID REFERENCES courses(id),
        test_id UUID REFERENCES tests(id),
        icon VARCHAR(10) DEFAULT '🏆'
      );
    `);
    console.log('✓ Таблица certificates');

    await client.query(`
      CREATE TABLE IF NOT EXISTS user_progress (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        completed_lessons UUID[] DEFAULT ARRAY[]::UUID[],
        lessons_done INTEGER DEFAULT 0,
        total_lessons INTEGER DEFAULT 0,
        test_score INTEGER,
        test_passed BOOLEAN DEFAULT false,
        test_taken_at TIMESTAMP,
        completed_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(user_id, course_id)
      );
    `);
    console.log('✓ Таблица user_progress');

    await client.query(`
      CREATE TABLE IF NOT EXISTS user_certificates (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        certificate_id UUID NOT NULL REFERENCES certificates(id) ON DELETE CASCADE,
        issued_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(user_id, certificate_id)
      );
    `);
    console.log('✓ Таблица user_certificates');

    // ── ИНДЕКСЫ ───────────────────────────────────────────────────────────────
    await client.query(`CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_progress_user ON user_progress(user_id);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_progress_course ON user_progress(course_id);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_lessons_course ON lessons(course_id);`);
    console.log('✓ Индексы созданы');

    // ── SEED: ПОЛЬЗОВАТЕЛИ ────────────────────────────────────────────────────
    const adminPass = await bcrypt.hash('admin123', 10);
    const userPass  = await bcrypt.hash('pass123', 10);

    const usersData = [
      ['Администратор', 'admin@argusrus.ru', adminPass, 'admin', 'argusrus.ru', 'АД'],
      ['Мария Соколова', 'maria@argusrus.ru', userPass, 'staff', 'argusrus.ru', 'МС'],
      ['Двери Урал', 'ural@dealer.ru', userPass, 'dealer', 'dveriberloga.ru', 'ДУ'],
      ['АлексДвери МСК', 'alex@dealer.ru', userPass, 'dealer', 'alex-doors.ru', 'АМ'],
      ['Иван Петров', 'ivan@argusrus.ru', userPass, 'staff', 'alex-doors.ru', 'ИП'],
    ];

    const userIds = {};
    for (const [name, email, password, role, org, avatar] of usersData) {
      const res = await client.query(`
        INSERT INTO users (name, email, password, role, org, avatar)
        VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (email) DO UPDATE SET name=EXCLUDED.name
        RETURNING id
      `, [name, email, password, role, org, avatar]);
      userIds[email] = res.rows[0].id;
    }
    console.log('✓ Пользователи созданы');

    // ── SEED: КУРСЫ ───────────────────────────────────────────────────────────
    const coursesData = [
      {
        title: 'Продуктовая линейка АРГУС 2024',
        category: 'Продукт', icon: '🚪', color: '#E8D5D5',
        duration: '2 ч', audience: ['staff','dealer','admin'],
        description: 'Полное знание ассортимента дверей АРГУС: серии, характеристики, конкурентные преимущества.',
        lessons: [
          { title: 'Введение в ассортимент', content: 'АРГУС является эксклюзивным дистрибьютором завода dveriargus.ru. В ассортименте представлены двери серий: Премиум, Стандарт, Эконом и специальные серии для застройщиков.\n\nОсновные серии:\n• **Берлога** — флагманская серия с усиленным полотном и тройным уплотнением\n• **Стандарт** — оптимальное соотношение цена/качество\n• **Эконом** — доступные решения для массового сегмента' },
          { title: 'Технические характеристики', content: '**Толщина полотна:** 75 мм (Премиум), 65 мм (Стандарт), 55 мм (Эконом)\n\n**Замки:** 1-3 замка в зависимости от серии\n\n**Утеплитель:** минеральная вата + пенополистирол\n\n**Отделка:** МДФ, экошпон, металл с порошковым покрытием' },
          { title: 'Конкурентные преимущества', content: '✓ Собственное производство — завод dveriargus.ru\n✓ Гарантия 3 года на все изделия\n✓ Срок поставки 7-14 дней\n✓ Индивидуальные размеры под заказ\n✓ Сертификаты ГОСТ и пожарной безопасности' },
        ],
        test: {
          title: 'Знание продуктовой линейки', passing_score: 75, time_limit: 30,
          questions: [
            { text: 'Какова толщина полотна двери серии Премиум?', options: ['55 мм','65 мм','75 мм','85 мм'], correct: 2 },
            { text: 'Сколько лет гарантии предоставляет АРГУС?', options: ['1 год','2 года','3 года','5 лет'], correct: 2 },
            { text: 'Какой завод является производителем дверей АРГУС?', options: ['berloga.ru','dveriargus.ru','argusrus.ru','alex-doors.ru'], correct: 1 },
            { text: 'Какова минимальная толщина полотна в линейке АРГУС?', options: ['45 мм','55 мм','65 мм','75 мм'], correct: 1 },
            { text: 'Какой срок поставки стандартных дверей АРГУС?', options: ['3-5 дней','7-14 дней','20-30 дней','1-2 месяца'], correct: 1 },
          ]
        },
        cert: { title: 'Специалист по продукту АРГУС', icon: '🏆' }
      },
      {
        title: 'Скрипты продаж и работа с возражениями',
        category: 'Продажи', icon: '💬', color: '#D5E8D5',
        duration: '1.5 ч', audience: ['staff','admin'],
        description: 'Эффективные техники продаж дверей: от первого контакта до закрытия сделки.',
        lessons: [
          { title: 'Первый контакт с клиентом', content: 'Скрипт приветствия:\n\n«Добрый день! Меня зовут [имя], я представляю компанию АРГУС. Чем могу помочь с выбором двери?»\n\n**Ключевые правила:**\n• Улыбка и открытая поза\n• Назвать своё имя и компанию\n• Открытый вопрос о потребности' },
          { title: 'Работа с возражениями', content: '**«Дорого»**\n→ «Эта дверь прослужит 15+ лет. В пересчёте на день это меньше чашки кофе. Плюс гарантия 3 года.»\n\n**«Видел дешевле»**\n→ «Давайте сравним характеристики — толщину полотна, замки, утеплитель.»\n\n**«Подумаю»**\n→ «Что именно вас смущает? Цена, характеристики или сроки?»' },
        ],
        test: {
          title: 'Техники продаж', passing_score: 70, time_limit: 20,
          questions: [
            { text: 'Как правильно ответить на возражение «Дорого»?', options: ['Предложить скидку','Сравнить стоимость в пересчёте на срок службы','Согласиться','Назвать дешёвый аналог'], correct: 1 },
            { text: 'Что нужно сделать при первом контакте с клиентом?', options: ['Сразу назвать цену','Представиться и задать открытый вопрос','Показать каталог','Спросить бюджет'], correct: 1 },
            { text: 'Как работать с возражением «Подумаю»?', options: ['Подождать звонка','Уточнить конкретный источник сомнений','Дать скидку','Оставить каталог'], correct: 1 },
          ]
        },
        cert: { title: 'Эксперт по продажам', icon: '⭐' }
      },
      {
        title: 'Замер и монтаж дверных блоков',
        category: 'Монтаж', icon: '📐', color: '#D5D5E8',
        duration: '3 ч', audience: ['staff','admin'],
        description: 'Технология правильного замера и профессионального монтажа дверей АРГУС.',
        lessons: [
          { title: 'Техника замера проёма', content: 'Правила замера:\n\n1. Замер высоты: 3 точки (лево, центр, право) — берём минимум\n2. Замер ширины: 3 точки (верх, центр, низ) — берём минимум\n3. Замер глубины стены\n4. Проверка вертикали и горизонтали\n\n**Допуски:** ±5 мм для стандартных проёмов, ±3 мм для нестандартных' },
          { title: 'Последовательность монтажа', content: '1. Подготовка проёма (очистка, выравнивание)\n2. Установка коробки\n3. Выставление по уровню\n4. Крепление анкерами (мин. 4 точки)\n5. Монтаж полотна\n6. Регулировка петель\n7. Запенивание\n8. Установка наличников\n9. Финальная проверка' },
        ],
        test: {
          title: 'Монтаж и замер', passing_score: 80, time_limit: 25,
          questions: [
            { text: 'В скольких точках измеряется высота проёма?', options: ['1','2','3','4'], correct: 2 },
            { text: 'Минимальное количество анкерных точек при монтаже коробки?', options: ['2','3','4','6'], correct: 2 },
            { text: 'Допуск при замере стандартного проёма?', options: ['±2 мм','±5 мм','±10 мм','±15 мм'], correct: 1 },
          ]
        },
        cert: { title: 'Сертифицированный монтажник', icon: '🏅' }
      },
      {
        title: 'Работа дилера: от заявки до поставки',
        category: 'Для дилеров', icon: '🤝', color: '#E8E0D0',
        duration: '2 ч', audience: ['dealer','admin'],
        description: 'Полный цикл работы авторизованного дилера АРГУС.',
        lessons: [
          { title: 'Как стать дилером АРГУС', content: '**Базовый дилер:** от 50 дверей/мес\n**Серебряный дилер:** от 150 дверей/мес — скидка 5%\n**Золотой дилер:** от 300 дверей/мес — скидка 10%\n\nДокументы: ИНН/КПП, ОГРН, банковские реквизиты' },
          { title: 'Процесс оформления заказа', content: '1. Заявка через портал или менеджера\n2. Согласование спецификации\n3. Счёт на оплату (срок 3 рабочих дня)\n4. Производство: 7-14 рабочих дней\n5. Уведомление о готовности\n6. Отгрузка / самовывоз\n7. Подписание ТН и счёт-фактуры' },
        ],
        test: {
          title: 'Квалификация дилера АРГУС', passing_score: 80, time_limit: 40,
          questions: [
            { text: 'С какого объёма начинается статус «Серебряный дилер»?', options: ['50 дверей/мес','100 дверей/мес','150 дверей/мес','200 дверей/мес'], correct: 2 },
            { text: 'Сколько дней даётся на оплату счёта?', options: ['1 день','3 дня','7 дней','14 дней'], correct: 1 },
            { text: 'Какая скидка у «Золотого дилера»?', options: ['3%','5%','7%','10%'], correct: 3 },
          ]
        },
        cert: { title: 'Авторизованный дилер АРГУС', icon: '🥇' }
      },
      {
        title: 'Добро пожаловать в АРГУС',
        category: 'Онбординг', icon: '⭐', color: '#E8D5B0',
        duration: '40 мин', audience: ['staff','admin'],
        description: 'Знакомство с компанией, структурой, ценностями и правилами работы.',
        lessons: [
          { title: 'История и миссия АРГУС', content: '**Компания АРГУС** — эксклюзивный дистрибьютор завода dveriargus.ru.\n\nМы представлены на трёх платформах:\n• **argusrus.ru** — основной сайт\n• **dveriberloga.ru** — серия «Берлога»\n• **alex-doors.ru** — розничная сеть\n\n**Наша миссия:** обеспечить каждого клиента надёжной защитой дома.\n\n**Ценности:** Качество. Надёжность. Партнёрство.' },
        ],
        test: null,
        cert: null
      },
    ];

    for (const courseData of coursesData) {
      // Создаём курс
      const adminId = userIds['admin@argusrus.ru'];
      const cRes = await client.query(`
        INSERT INTO courses (title, category, icon, color, duration, description, audience, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id
      `, [courseData.title, courseData.category, courseData.icon, courseData.color,
          courseData.duration, courseData.description, courseData.audience, adminId]);
      const courseId = cRes.rows[0].id;

      // Уроки
      for (let i = 0; i < courseData.lessons.length; i++) {
        const l = courseData.lessons[i];
        await client.query(`
          INSERT INTO lessons (course_id, title, content, sort_order)
          VALUES ($1,$2,$3,$4)
        `, [courseId, l.title, l.content, i]);
      }

      // Тест и вопросы
      if (courseData.test) {
        const tRes = await client.query(`
          INSERT INTO tests (course_id, title, passing_score, time_limit)
          VALUES ($1,$2,$3,$4) RETURNING id
        `, [courseId, courseData.test.title, courseData.test.passing_score, courseData.test.time_limit]);
        const testId = tRes.rows[0].id;

        for (let i = 0; i < courseData.test.questions.length; i++) {
          const q = courseData.test.questions[i];
          await client.query(`
            INSERT INTO questions (test_id, text, options, correct_index, sort_order)
            VALUES ($1,$2,$3,$4,$5)
          `, [testId, q.text, q.options, q.correct, i]);
        }

        // Сертификат
        if (courseData.cert) {
          await client.query(`
            INSERT INTO certificates (title, course_id, test_id, icon)
            VALUES ($1,$2,$3,$4)
          `, [courseData.cert.title, courseId, testId, courseData.cert.icon]);
        }
      }
    }
    console.log('✓ Курсы, уроки, тесты, сертификаты созданы');

    await client.query('COMMIT');
    console.log('\n✅ Миграция завершена успешно!');
    console.log('\n📋 Данные для входа:');
    console.log('   Админ:     admin@argusrus.ru / admin123');
    console.log('   Сотрудник: maria@argusrus.ru / pass123');
    console.log('   Дилер:     ural@dealer.ru / pass123');

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Ошибка миграции:', err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch(console.error);

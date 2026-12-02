-- Up Migration
-- Home modules: groceries, tasks, cookbook and meal planning. Each row belongs
-- to one account, like the finance tables.

CREATE TABLE IF NOT EXISTS grocery_items (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    quantity DECIMAL(10,2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
    unit VARCHAR(30),
    price DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
    aisle VARCHAR(30) NOT NULL DEFAULT 'other'
        CHECK (aisle IN ('produce', 'meat', 'dairy', 'bakery', 'pantry', 'frozen', 'beverages', 'household', 'other')),
    is_checked BOOLEAN NOT NULL DEFAULT FALSE,
    note VARCHAR(300),
    -- Set when a shopping trip is finished. Kept so past items can be re-added.
    archived_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_grocery_items_user ON grocery_items(user_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_grocery_items_history ON grocery_items(user_id, archived_at DESC) WHERE archived_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS tasks (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- A subtask points at its task. Only one level is allowed.
    parent_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    notes TEXT,
    priority VARCHAR(10) NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    status VARCHAR(10) NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
    due_date DATE,
    completed_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id);

CREATE TABLE IF NOT EXISTS dishes (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    kind VARCHAR(10) NOT NULL DEFAULT 'cook' CHECK (kind IN ('cook', 'order')),
    meal_types TEXT[] NOT NULL DEFAULT '{}'
        CHECK (meal_types <@ ARRAY['breakfast', 'lunch', 'dinner', 'snack']::text[]),
    servings INTEGER NOT NULL DEFAULT 1 CHECK (servings BETWEEN 1 AND 100),
    prep_minutes INTEGER CHECK (prep_minutes BETWEEN 0 AND 1440),
    instructions TEXT,
    is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_dishes_user ON dishes(user_id);

CREATE TABLE IF NOT EXISTS dish_ingredients (
    id SERIAL PRIMARY KEY,
    dish_id INTEGER NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    quantity DECIMAL(10,2) CHECK (quantity > 0),
    unit VARCHAR(30),
    sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_dish_ingredients_dish ON dish_ingredients(dish_id);

CREATE TABLE IF NOT EXISTS meal_plan_entries (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    slot VARCHAR(10) NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner', 'snack')),
    -- The dish may be deleted later; the title keeps the plan readable.
    dish_id INTEGER REFERENCES dishes(id) ON DELETE SET NULL,
    title VARCHAR(150) NOT NULL,
    created_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_meal_plan_user_date ON meal_plan_entries(user_id, date);

-- Down Migration
DROP INDEX IF EXISTS idx_meal_plan_user_date;
DROP TABLE IF EXISTS meal_plan_entries;
DROP INDEX IF EXISTS idx_dish_ingredients_dish;
DROP TABLE IF EXISTS dish_ingredients;
DROP INDEX IF EXISTS idx_dishes_user;
DROP TABLE IF EXISTS dishes;
DROP INDEX IF EXISTS idx_tasks_parent;
DROP INDEX IF EXISTS idx_tasks_user;
DROP TABLE IF EXISTS tasks;
DROP INDEX IF EXISTS idx_grocery_items_history;
DROP INDEX IF EXISTS idx_grocery_items_user;
DROP TABLE IF EXISTS grocery_items;

-- Store Pilot SQLite Schema (store.db)
-- Note: Prices and stock quantities are seeded placeholder values for demo/testing.

PRAGMA foreign_keys = ON;

DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS shelves;
DROP TABLE IF EXISTS racks;
DROP TABLE IF EXISTS categories;

CREATE TABLE categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    floor INTEGER NOT NULL
);

CREATE TABLE racks (
    id TEXT PRIMARY KEY,
    floor INTEGER NOT NULL,
    aisle TEXT NOT NULL,
    category_id INTEGER NOT NULL,
    label TEXT NOT NULL,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT
);

CREATE TABLE shelves (
    id TEXT PRIMARY KEY,
    rack_id TEXT NOT NULL,
    shelf_number INTEGER NOT NULL,
    UNIQUE (rack_id, shelf_number),
    FOREIGN KEY (rack_id) REFERENCES racks(id) ON DELETE CASCADE
);

CREATE TABLE products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sku TEXT NOT NULL UNIQUE,
    barcode TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL UNIQUE,
    category_id INTEGER NOT NULL,
    rack_id TEXT NOT NULL,
    shelf_id TEXT NOT NULL,
    slot INTEGER NOT NULL,
    position_x REAL NOT NULL,
    position_y REAL NOT NULL,
    position_z REAL NOT NULL,
    node_name TEXT NOT NULL UNIQUE,
    price REAL NOT NULL,        -- Placeholder INR price
    stock INTEGER NOT NULL,     -- Placeholder stock quantity
    status TEXT NOT NULL CHECK (status IN ('in_stock', 'low_stock', 'out_of_stock')),
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
    FOREIGN KEY (rack_id) REFERENCES racks(id) ON DELETE RESTRICT,
    FOREIGN KEY (shelf_id) REFERENCES shelves(id) ON DELETE RESTRICT
);

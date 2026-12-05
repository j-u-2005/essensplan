-- Zubereitungsschritte eigener Rezepte (idempotent, kann gefahrlos mehrfach ausgeführt werden)
CREATE TABLE IF NOT EXISTS recipe_steps (
  recipe_id INTEGER PRIMARY KEY,
  steps TEXT NOT NULL DEFAULT '[]'
);

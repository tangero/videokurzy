-- Better Auth 1.7 čeká v tabulce account sloupec password, i když je zapnutý jen magic link.
-- Zůstává prázdný. Spustit PŘED nasazením kódu, starší verzi nevadí.
ALTER TABLE account ADD COLUMN password TEXT;

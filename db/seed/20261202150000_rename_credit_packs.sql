-- Players see dollars, never credits (docs/CREDIT-MATH.md): the packs are named by what they add to the AI balance.
-- `credits` (1 credit = $0.01) stays the backend unit.
UPDATE products SET name = '$5 AI top-up' WHERE code = 'credits_5';
UPDATE products SET name = '$10 AI top-up' WHERE code = 'credits_10';
UPDATE products SET name = '$25 AI top-up' WHERE code = 'credits_25';

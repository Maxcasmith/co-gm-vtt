// Street-name tables: a first word, a second word and a suffix, rolled together ("Blue" + "Water" + "Lane"). Main
// streets take the major suffixes, lanes the minor ones. Pure data — townAddresses.ts does the rolling.

export const STREET_FIRST = [
  'Blue', 'Old', 'High', 'Low', 'Long', 'Broad', 'Narrow', 'Copper', 'Iron', 'Silver',
  'Golden', 'Red', 'Green', 'Black', 'White', 'Grey', 'Elm', 'Oak', 'Ash', 'Willow',
  'Hazel', 'Rowan', 'Holly', 'Thorn', 'Salt', 'Stone', 'Chalk', 'Flint', 'Moss', 'Fern',
  'Crooked', 'Little', 'Upper', 'Nether', 'North', 'South', 'East', 'West', 'King', 'Queen',
  'Bishop', 'Friar', 'Cold', 'Sweet', 'Bright', 'Quiet', 'Hollow', 'Wide', 'Pale', 'Rose',
];

export const STREET_SECOND = [
  'Water', 'Mill', 'Bell', 'Kettle', 'Market', 'Bridge', 'Well', 'Cross', 'Hill', 'Field',
  'Brook', 'Ford', 'Gate', 'Tower', 'Chapel', 'Barrow', 'Hearth', 'Anvil', 'Lantern', 'Candle',
  'Barrel', 'Wheel', 'Plough', 'Sheaf', 'Hay', 'Wool', 'Cloth', 'Loom', 'Hammer', 'Tallow',
  'Pond', 'Spring', 'Marsh', 'Meadow', 'Orchard', 'Garden', 'Fold', 'Crow', 'Swan', 'Heron',
  'Fox', 'Hart', 'Hound', 'Horse', 'Goose', 'Lamb', 'Bread', 'Cheese', 'Pepper', 'Honey',
];

export const STREET_SUFFIX_MAJOR = ['Street', 'Road', 'Way', 'Gate', 'Row', 'Parade', 'Causeway'];

export const STREET_SUFFIX_MINOR = ['Lane', 'Alley', 'Close', 'Court', 'Wynd', 'Walk', 'Passage', 'Yard', 'Mews', 'Steps', 'Ginnel', 'Rise'];

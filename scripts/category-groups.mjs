// Categories that make up each mood group. scripts/build-quote-index.mjs turns
// these into byte ranges and bench/load.mjs uses the same lists to verify that
// a sampled saying belongs to its mood.
export const WISE_CATEGORIES = [
  'modernWise',
  'wisdom',
  'platitudes',
  'tao',
  'fortunes',
  'love',
  'education',
  'science',
  'work',
  'law',
  'medicine',
  'proverbs',
  'prestonProverbs',
  'aesopMorals',
  'dhammapada',
  'bibleProverbs',
  'sundialMottoes',
  'bookOfWiseSayings',
  'epictetus',
  'confucius',
  'laRochefoucauld',
  'poorRichard',
]

export const FUNNY_CATEGORIES = [
  'modernFunny',
  'humorists',
  'kids',
  'zippy',
  'riddles',
  'definitions',
  'food',
  'pets',
  'sports',
  'pratchett',
  'knghtbrd',
  'devilsDictionary',
]

export const ZH_WISE_CATEGORIES = ['zhWise']
export const ZH_FUNNY_CATEGORIES = ['zhFunny']

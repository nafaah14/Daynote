/**
 * Quote of the day: short lines from writers and thinkers whose work is long out of copyright.
 * The day picks one (same quote on every device that day); "Another" steps through the rest.
 */
export const QUOTES = [
  ['The journey of a thousand miles begins with one step.', 'Lao Tzu'],
  ['Well done is better than well said.', 'Benjamin Franklin'],
  ['We suffer more often in imagination than in reality.', 'Seneca'],
  ['Do what you can, with what you have, where you are.', 'Theodore Roosevelt'],
  ['Well begun is half done.', 'Aristotle'],
  ['Knowing is not enough; we must apply.', 'Johann Wolfgang von Goethe'],
  ['Waste no more time arguing about what a good man should be. Be one.', 'Marcus Aurelius'],
  ['Lost time is never found again.', 'Benjamin Franklin'],
  ['Energy and persistence conquer all things.', 'Benjamin Franklin'],
  ['Nothing is particularly hard if you divide it into small jobs.', 'Henry Ford'],
  ['Act as if what you do makes a difference. It does.', 'William James'],
  ['He who has a why to live can bear almost any how.', 'Friedrich Nietzsche'],
  ['To be prepared is half the victory.', 'Miguel de Cervantes'],
  ['Patience is bitter, but its fruit is sweet.', 'Jean-Jacques Rousseau'],
  ['Fortune favours the bold.', 'Virgil'],
  ['Begin, be bold, and venture to be wise.', 'Horace'],
  ['No man ever steps in the same river twice.', 'Heraclitus'],
  ['The unexamined life is not worth living.', 'Socrates'],
  ['Do not wait to strike till the iron is hot; but make it hot by striking.', 'W. B. Yeats'],
  ['Whether you think you can, or you think you can’t — you’re right.', 'Henry Ford'],
  ['Time is the most valuable thing a man can spend.', 'Theophrastus'],
  ['Character is destiny.', 'Heraclitus'],
  ['To improve is to change; to be perfect is to change often.', 'Winston Churchill'],
  ['Plans are nothing; planning is everything.', 'Dwight D. Eisenhower'],
  ['Happiness depends upon ourselves.', 'Aristotle'],
  ['First say to yourself what you would be; and then do what you have to do.', 'Epictetus'],
  ['Wealth consists not in having great possessions, but in having few wants.', 'Epictetus'],
  ['No great thing is created suddenly.', 'Epictetus'],
  ['Don’t explain your philosophy. Embody it.', 'Epictetus'],
  ['Dost thou love life? Then do not squander time, for that’s the stuff life is made of.', 'Benjamin Franklin'],
  ['An investment in knowledge pays the best interest.', 'Benjamin Franklin'],
  ['He that can have patience can have what he will.', 'Benjamin Franklin'],
  ['Great things are not done by impulse, but by a series of small things brought together.', 'Vincent van Gogh'],
  ['Life is short, art long.', 'Hippocrates'],
  ['Write it on your heart that every day is the best day in the year.', 'Ralph Waldo Emerson'],
  ['Nothing great was ever achieved without enthusiasm.', 'Ralph Waldo Emerson'],
  ['Our life is frittered away by detail. Simplify, simplify.', 'Henry David Thoreau'],
  ['Difficulties strengthen the mind, as labour does the body.', 'Seneca'],
  ['Begin at once to live, and count each separate day as a separate life.', 'Seneca'],
  ['While we are postponing, life speeds by.', 'Seneca'],
  ['The impediment to action advances action. What stands in the way becomes the way.', 'Marcus Aurelius'],
  ['Very little is needed to make a happy life.', 'Marcus Aurelius'],
  ['The man who moves a mountain begins by carrying away small stones.', 'Confucius'],
  ['It does not matter how slowly you go as long as you do not stop.', 'Confucius'],
  ['Small deeds done are better than great deeds planned.', 'Peter Marshall'],
  ['Simplicity is the ultimate sophistication.', 'Leonardo da Vinci'],
];

/** Today's quote index: the same all day, a different one tomorrow. */
export function quoteOfDay(date = new Date()) {
  const start = new Date(date.getFullYear(), 0, 0);
  const dayOfYear = Math.floor((date - start) / 864e5);
  return (dayOfYear * 7 + date.getFullYear()) % QUOTES.length;
}

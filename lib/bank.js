import { FACTS } from "./facts.js";

export const CHOICES = [
  { id: "sci-01", category: "Science", prompt: "What gas do plants take in from the air to make food?", options: ["Oxygen", "Carbon dioxide", "Nitrogen", "Helium"], answer: 1, why: "Plants use carbon dioxide, water and sunlight to make sugar. They give off oxygen." },
  { id: "sci-02", category: "Science", prompt: "What is the boiling point of water at sea level?", options: ["50 °C", "90 °C", "100 °C", "120 °C"], answer: 2, why: "At sea level, pure water boils at 100 °C. On high mountains it boils at a lower temperature." },
  { id: "sci-03", category: "Science", prompt: "Which part of the cell holds most of its DNA?", options: ["Nucleus", "Membrane", "Ribosome", "Vacuole"], answer: 0, why: "In plant and animal cells, most DNA sits in the nucleus." },
  { id: "sci-04", category: "Science", prompt: "What force pulls objects toward the Earth?", options: ["Magnetism", "Friction", "Gravity", "Tension"], answer: 2, why: "Gravity pulls every mass toward every other mass. The Earth is big, so its pull is strong." },
  { id: "sci-05", category: "Science", prompt: "Which of these is a liquid metal at room temperature?", options: ["Iron", "Mercury", "Copper", "Aluminium", "Tin"], answer: 1, why: "Mercury melts at about −39 °C, so it is liquid in a normal room." },
  { id: "sci-06", category: "Science", prompt: "How many bones does an adult human have?", options: ["106", "206", "306", "406"], answer: 1, why: "Babies have about 300 bones. Many fuse as they grow, which leaves 206 in adults." },
  { id: "sci-07", category: "Science", prompt: "What does H₂O stand for?", options: ["Salt", "Water", "Hydrogen gas", "Ozone"], answer: 1, why: "H₂O is two hydrogen atoms bonded to one oxygen atom: water." },
  { id: "spc-01", category: "Space", prompt: "Which planet is closest to the Sun?", options: ["Venus", "Earth", "Mars", "Mercury"], answer: 3, why: "Mercury orbits closest to the Sun and goes around it in 88 days." },
  { id: "spc-02", category: "Space", prompt: "Which is the largest planet in our solar system?", options: ["Saturn", "Jupiter", "Neptune", "Earth"], answer: 1, why: "Jupiter is more than twice as massive as all the other planets together." },
  { id: "spc-03", category: "Space", prompt: "What is the Sun?", options: ["A planet", "A moon", "A star", "A comet"], answer: 2, why: "The Sun is a star. Its light takes about 8 minutes to reach Earth." },
  { id: "spc-04", category: "Space", prompt: "How many planets are in our solar system?", options: ["Seven", "Eight", "Nine", "Ten", "Eleven"], answer: 1, why: "There are eight planets. Pluto was reclassified as a dwarf planet in 2006." },
  { id: "spc-05", category: "Space", prompt: "Which planet is known as the Red Planet?", options: ["Mars", "Venus", "Jupiter", "Uranus"], answer: 0, why: "Iron oxide, a kind of rust, in its soil and dust makes Mars look red." },
  { id: "geo-01", category: "Geography", prompt: "Which is the largest ocean on Earth?", options: ["Atlantic", "Indian", "Arctic", "Pacific"], answer: 3, why: "The Pacific covers about a third of the Earth's surface." },
  { id: "geo-02", category: "Geography", prompt: "What is the capital city of Japan?", options: ["Osaka", "Kyoto", "Tokyo", "Seoul"], answer: 2, why: "Tokyo is Japan's capital and one of the largest cities in the world." },
  { id: "geo-03", category: "Geography", prompt: "Which continent is the Sahara Desert on?", options: ["Asia", "Africa", "Australia", "South America"], answer: 1, why: "The Sahara covers much of North Africa. It is the largest hot desert on Earth." },
  { id: "geo-04", category: "Geography", prompt: "Which is the highest mountain above sea level?", options: ["K2", "Kilimanjaro", "Everest", "Mont Blanc"], answer: 2, why: "Mount Everest rises about 8,849 m above sea level." },
  { id: "geo-05", category: "Geography", prompt: "What is the capital city of Nigeria?", options: ["Lagos", "Abuja", "Kano", "Ibadan"], answer: 1, why: "Abuja replaced Lagos as Nigeria's capital in 1991." },
  { id: "geo-06", category: "Geography", prompt: "How many continents are there?", options: ["Four", "Five", "Six", "Seven", "Eight"], answer: 3, why: "The common model counts seven: Africa, Antarctica, Asia, Australia, Europe, North America and South America." },
  { id: "ani-01", category: "Animals", prompt: "Which animal is the largest that has ever lived?", options: ["African elephant", "Blue whale", "T. rex", "Giraffe"], answer: 1, why: "Blue whales can be about 30 m long. That is bigger than any known dinosaur." },
  { id: "ani-02", category: "Animals", prompt: "How many legs does a spider have?", options: ["Six", "Eight", "Ten", "Twelve"], answer: 1, why: "Spiders are arachnids, which have eight legs. Insects have six." },
  { id: "ani-03", category: "Animals", prompt: "Which of these is a mammal?", options: ["Shark", "Dolphin", "Octopus", "Salmon"], answer: 1, why: "Dolphins breathe air and feed their young milk, so they are mammals." },
  { id: "ani-04", category: "Animals", prompt: "Where do penguins live in the wild?", options: ["Arctic only", "Southern Hemisphere", "Deserts", "Rainforests"], answer: 1, why: "Almost all wild penguins live in the Southern Hemisphere. Polar bears live in the Arctic." },
  { id: "ani-05", category: "Animals", prompt: "What does a caterpillar turn into?", options: ["A beetle", "A spider", "A butterfly or moth", "A worm"], answer: 2, why: "A caterpillar is the larva of a butterfly or moth. It changes inside a chrysalis or cocoon." },
  { id: "mat-01", category: "Maths", prompt: "What is 7 × 8?", options: ["54", "56", "58", "64"], answer: 1, why: "7 × 8 = 56. A trick: 5, 6, 7, 8 → 56 = 7 × 8." },
  { id: "mat-02", category: "Maths", prompt: "How many sides does a hexagon have?", options: ["Five", "Six", "Seven", "Eight"], answer: 1, why: "Hexa means six. Honeycomb cells are hexagons." },
  { id: "mat-03", category: "Maths", prompt: "What is the square root of 81?", options: ["7", "8", "9", "10"], answer: 2, why: "9 × 9 = 81, so the square root of 81 is 9." },
  { id: "mat-04", category: "Maths", prompt: "Which number is prime?", options: ["21", "27", "29", "33"], answer: 2, why: "29 has no divisors other than 1 and itself. 21 = 3 × 7, 27 = 3 × 9 and 33 = 3 × 11." },
  { id: "mat-05", category: "Maths", prompt: "What is half of 3/4?", options: ["3/8", "1/4", "3/2", "1/2"], answer: 0, why: "Halving a fraction doubles its denominator: 3/4 ÷ 2 = 3/8." },
  { id: "mat-06", category: "Maths", prompt: "How many degrees are in a right angle?", options: ["45", "90", "180", "360", "60"], answer: 1, why: "A right angle is a quarter turn: 360 ÷ 4 = 90 degrees." },
  { id: "his-01", category: "History", prompt: "Who was the first person to walk on the Moon?", options: ["Yuri Gagarin", "Buzz Aldrin", "Neil Armstrong", "Sally Ride"], answer: 2, why: "Neil Armstrong stepped onto the Moon on 20 July 1969. Buzz Aldrin followed him." },
  { id: "his-02", category: "History", prompt: "Which ancient people built the pyramids of Giza?", options: ["Romans", "Egyptians", "Greeks", "Vikings"], answer: 1, why: "Ancient Egyptians built the Giza pyramids about 4,500 years ago." },
  { id: "his-03", category: "History", prompt: "Who painted the Mona Lisa?", options: ["Van Gogh", "Picasso", "Leonardo da Vinci", "Michelangelo"], answer: 2, why: "Leonardo da Vinci painted it in the early 1500s. It hangs in the Louvre in Paris." },
  { id: "tec-01", category: "Technology", prompt: "What does CPU stand for?", options: ["Central Processing Unit", "Computer Power Unit", "Core Program Utility", "Central Print Unit"], answer: 0, why: "The CPU runs the instructions of a computer program." },
  { id: "tec-02", category: "Technology", prompt: "How many bits are in one byte?", options: ["4", "8", "16", "32"], answer: 1, why: "A byte has 8 bits, so it can hold 256 different values." },
];

export const BANK = [...CHOICES, ...FACTS];
export const QUESTIONS_PER_GAME = 10;
export const CHOICES_PER_GAME = 5;

function shuffled(list, rand) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function seeded(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function optionOrder(q, seed) {
  return shuffled(q.options.map((_, i) => i), seeded(`${seed}:${q.id}`));
}

export function shownAnswer(q, seed) {
  return optionOrder(q, seed).indexOf(q.answer);
}

export function publicQuestion(q, seed) {
  return { id: q.id, category: q.category, prompt: q.prompt, options: optionOrder(q, seed).map((i) => q.options[i]) };
}

export function pickQuestions(n = QUESTIONS_PER_GAME, rand = Math.random) {
  const choices = shuffled(CHOICES, rand).slice(0, Math.min(CHOICES_PER_GAME, n));
  const facts = shuffled(FACTS, rand).slice(0, n - choices.length);
  return shuffled([...choices, ...facts], rand);
}

export const byId = new Map(BANK.map((q) => [q.id, q]));

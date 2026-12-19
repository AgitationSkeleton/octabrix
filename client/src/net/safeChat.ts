/**
 * Safe Chat: the only way to talk. There is no free text anywhere; players pick phrases from this
 * fixed tree and the server relays the phrase id, never text. The server bundles this file and
 * refuses any id that is not in it. Keep everything family-friendly.
 *
 * A node with `children` is a menu. Picking a leaf says its `text`. A menu with `say` can also be
 * picked itself (it says `say`), e.g. "What's your favorite animal?" opening the answers.
 * Ids are dotted paths and must never change once shipped (old clients send them); add new ids
 * instead of renaming.
 *
 * Emotes are separate commands (sit, dance, ...) relayed as emote ids.
 */

export interface PhraseNode {
  id: string;
  text: string;
  /** For a menu: what picking the menu itself says (optional). */
  say?: string;
  children?: PhraseNode[];
}

export interface EmoteDef {
  id: string;
  label: string;
  /** Typed shortcut, e.g. "/dance" (the menu also lists them). */
  command: string;
}

// Short helpers so the tree reads as data.
const p = (id: string, text: string): PhraseNode => ({ id, text });
const menu = (id: string, text: string, children: PhraseNode[], say?: string): PhraseNode => ({ id, text, children, ...(say ? { say } : {}) });

export const SAFE_CHAT_TREE: PhraseNode[] = [
  menu('greet', 'Greetings', [
    p('greet.hello', 'Hello!'),
    p('greet.hi', 'Hi!'),
    p('greet.heyall', 'Hey everyone!'),
    p('greet.welcome', 'Welcome!'),
    p('greet.goodbye', 'Goodbye!'),
    p('greet.later', 'See you later!'),
    p('greet.night', 'Good night!'),
    p('greet.back', "I'm back!"),
  ]),
  menu('ans', 'Answers', [
    p('ans.yes', 'Yes'),
    p('ans.no', 'No'),
    p('ans.maybe', 'Maybe'),
    p('ans.ok', 'OK'),
    p('ans.sure', 'Sure!'),
    p('ans.nothanks', 'No thanks'),
    p('ans.dunno', "I don't know"),
    p('ans.agree', 'I agree!'),
  ]),
  menu('manners', 'Manners', [
    p('manners.thanks', 'Thanks!'),
    p('manners.welcome', "You're welcome!"),
    p('manners.please', 'Please?'),
    p('manners.sorry', 'Sorry!'),
    p('manners.excuse', 'Excuse me'),
    p('manners.nice', 'Nice!'),
    p('manners.np', 'No problem!'),
  ]),
  menu('ask', 'Questions', [
    p('ask.howareyou', 'How are you?'),
    p('ask.whatsup', "What's up?"),
    p('ask.play', 'Want to play?'),
    p('ask.where', 'Where are you?'),
    p('ask.join', 'Can I join your team?'),
    p('ask.how', 'How did you do that?'),
    p('ask.rules', 'What are the rules?'),
  ]),
  menu('mood', 'Feelings', [
    p('mood.happy', "I'm happy!"),
    p('mood.yay', 'Yay!'),
    p('mood.wow', 'Wow!'),
    p('mood.cool', 'Cool!'),
    p('mood.awesome', 'Awesome!'),
    p('mood.haha', 'Haha!'),
    p('mood.hmm', 'Hmm...'),
    p('mood.aww', 'Aww.'),
    p('mood.oops', 'Oops!'),
    p('mood.confused', "I'm confused."),
  ]),
  menu('build', 'Building', [
    p('build.nice', 'Nice build!'),
    p('build.what', 'What are you building?'),
    p('build.help', 'Can I help?'),
    p('build.castle', "Let's build a castle!"),
    p('build.more', 'Need more bricks!'),
    p('build.careful', "Don't knock it over!"),
    p('build.done', "It's finished!"),
    p('build.look', 'Come look at this!'),
    p('build.colors', 'Love the colors!'),
  ]),
  menu('game', 'Game', [
    p('game.go', "Let's go!"),
    p('game.here', 'Over here!'),
    p('game.follow', 'Follow me!'),
    p('game.wait', 'Wait for me!'),
    p('game.behind', 'Behind you!'),
    p('game.watch', 'Watch out!'),
    p('game.attack', 'Attack!'),
    p('game.defend', 'Defend the base!'),
    p('game.retreat', 'Retreat!'),
    p('game.help', 'Need help!'),
    p('game.luck', 'Good luck!'),
    p('game.fun', 'Have fun!'),
    p('game.rematch', 'Rematch?'),
    p('game.oneMore', 'One more round!'),
    p('game.niceShot', 'Nice shot!'),
  ]),
  menu('slang', 'Gamer talk', [
    p('slang.allurbase', 'All ur base r belong 2 us!'),
    p('slang.pwned', 'pwned!'),
    p('slang.brb', 'brb'),
    p('slang.afk', 'afk'),
    p('slang.gg', 'gg'),
    p('slang.lol', 'lol'),
    p('slang.rofl', 'rofl'),
    p('slang.woot', 'w00t!'),
    p('slang.leet', 'l33t skillz'),
    p('slang.ftw', 'FTW!'),
    p('slang.omg', 'OMG!'),
    p('slang.epicwin', 'Epic win!'),
    p('slang.epicfail', 'Epic fail!'),
    p('slang.kthxbai', 'kthxbai'),
    p('slang.over9000', "It's over 9000!"),
    p('slang.barrelroll', 'Do a barrel roll!'),
    p('slang.cake', 'The cake is a lie!'),
    p('slang.leeroy', 'Leeroy Jenkins!!!'),
    p('slang.cheezburger', 'I can has cheezburger?'),
    p('slang.pewpew', 'Pew pew pew!'),
    p('slang.noob', 'I am such a n00b'),
  ]),
  menu(
    'animal',
    'Favorite animal',
    [
      p('animal.dogs', 'Dogs!'),
      p('animal.cats', 'Cats!'),
      p('animal.birds', 'Birds!'),
      p('animal.penguins', 'Penguins!'),
      p('animal.sharks', 'Sharks!'),
      menu(
        'animal.myth',
        'Mythical creatures',
        [
          p('animal.myth.dragons', 'Dragons!'),
          p('animal.myth.unicorns', 'Unicorns!'),
          p('animal.myth.griffins', 'Griffins!'),
          p('animal.myth.nessie', 'The Loch Ness Monster!'),
          p('animal.myth.politicians', 'Truthful Politicians!'),
          p('animal.myth.socks', 'Socks that stay in pairs!'),
        ],
        'Mythical creatures, obviously.',
      ),
    ],
    "What's your favorite animal?",
  ),
  menu(
    'food',
    'Favorite food',
    [
      p('food.pizza', 'Pizza!'),
      p('food.tacos', 'Tacos!'),
      p('food.cake', 'Cake!'),
      p('food.icecream', 'Ice cream!'),
      menu(
        'food.veg',
        'Vegetables',
        [p('food.veg.broccoli', 'Broccoli, honestly.'), p('food.veg.carrots', 'Carrots!'), p('food.veg.fries', 'Fries count as vegetables, right?')],
        'I like vegetables.',
      ),
    ],
    "What's your favorite food?",
  ),
  menu(
    'color',
    'Favorite color',
    [
      p('color.red', 'Red!'),
      p('color.blue', 'Blue!'),
      p('color.green', 'Green!'),
      p('color.yellow', 'Yellow!'),
      p('color.all', 'All of them!'),
      p('color.studs', 'Whatever color has the most studs.'),
    ],
    "What's your favorite color?",
  ),
  menu(
    'weather',
    'Weather',
    [p('weather.sunny', 'Sunny here!'), p('weather.rain', "It's raining bricks!"), p('weather.snow', 'Snow day!'), p('weather.night', "It's night already?")],
    "How's the weather?",
  ),
];

export const EMOTES: EmoteDef[] = [
  { id: 'wave', label: 'Wave', command: '/wave' },
  { id: 'sit', label: 'Sit', command: '/sit' },
  { id: 'dance', label: 'Dance', command: '/dance' },
  { id: 'cheer', label: 'Cheer', command: '/cheer' },
  { id: 'point', label: 'Point', command: '/point' },
  { id: 'laugh', label: 'Laugh', command: '/laugh' },
  { id: 'shrug', label: 'Shrug', command: '/shrug' },
  { id: 'clap', label: 'Clap', command: '/clap' },
];

// ---- lookups ------------------------------------------------------------------------------------

const PHRASES = new Map<string, string>();
function index(nodes: PhraseNode[]) {
  for (const n of nodes) {
    if (n.children) {
      if (n.say) PHRASES.set(n.id, n.say);
      index(n.children);
    } else PHRASES.set(n.id, n.text);
  }
}
index(SAFE_CHAT_TREE);
const EMOTE_IDS = new Set(EMOTES.map((e) => e.id));

/** Every id that can be said. */
export const PHRASE_IDS: readonly string[] = [...PHRASES.keys()];

export function isPhraseId(id: unknown): id is string {
  return typeof id === 'string' && id.length <= 64 && PHRASES.has(id);
}

/** The text of a phrase id, or null if there is no such phrase. */
export function phraseText(id: string): string | null {
  return PHRASES.get(id) ?? null;
}

export function isEmoteId(id: unknown): id is string {
  return typeof id === 'string' && EMOTE_IDS.has(id);
}

export function emoteByCommand(cmd: string): EmoteDef | null {
  const c = cmd.trim().toLowerCase();
  return EMOTES.find((e) => e.command === c) ?? null;
}

/** The node at a path of ids (for menus), or null. */
export function findNode(id: string, nodes: PhraseNode[] = SAFE_CHAT_TREE): PhraseNode | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.children && id.startsWith(n.id + '.')) return findNode(id, n.children);
  }
  return null;
}

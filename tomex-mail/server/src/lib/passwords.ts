/** Passwords that guessing programs try first. Checked here, on this machine: nothing about a password is sent anywhere. */
const WORDS = new Set(`password passwort motdepasse contrasena senha pass passcode passphrase secret login signin admin administrator root user guest test testing default changeme
letmein welcome hello iloveyou loveyou lovely love sunshine princess monkey dragon football baseball basketball soccer hockey master superman batman spiderman starwars pokemon
shadow michael jennifer jessica jordan michelle daniel andrew joshua matthew ashley charlie thomas robert anthony nicole samantha hannah amanda buster hunter ranger tigger
flower freedom whatever trustno computer internet samsung google apple microsoft facebook instagram chelsea liverpool arsenal barcelona juventus manchester
summer winter spring autumn january february march april june july august september october november december monday friday sunday
qwerty qwertyuiop qwertyui qwertz azerty asdf asdfgh asdfghjkl zxcvbn zxcvbnm qazwsx qazwsxedc abc abcd abcde abcdef abcdefg abcdefgh abcdefghij
tomex tomexmail email mail gmail inbox account security secure mustang corvette ferrari mercedes porsche cheese cookie chocolate banana orange purple yellow silver golden diamond
killer matrix phoenix eagle tiger lion wolf bear ginger pepper maggie jasmine access money blessed jesus christ angel family forever friends baby babygirl nothing something`.split(/\s+/));
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', $: 's', '!': 'i', '|': 'l' };
const ROWS = ['abcdefghijklmnopqrstuvwxyz', '01234567890123456789', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1qaz2wsx3edc4rfv5tgb6yhn', 'qwertzuiop', 'azertyuiop'].flatMap((r) => [r, [...r].reverse().join('')]);

/** Whether the whole of it is common words, runs along a keyboard and digits. Anything else in it, even one unusual word, is enough to pass. */
export function easyToGuess(password: string): boolean {
  const lower = password.normalize('NFKC').toLowerCase();
  if (/^(.{1,5}?)\1+.{0,2}$/s.test(lower) || new Set(lower).size < 5) return true; // the same few characters again and again
  if (madeOf(lower.replace(/[\W_]/g, ''))) return true;
  return madeOf([...lower].map((c) => LEET[c] ?? c).join('').replace(/[\W_]/g, '')) || madeOf(lower.replace(/[\W\d_]+$/, '').replace(/./gs, (c) => LEET[c] ?? c).replace(/[\W_]/g, ''));
}
/** Up to two common pieces, with numbers around them. Three unrelated words are already a fair password. */
function madeOf(text: string, pieces = 2): boolean {
  if (/^\d*$/.test(text)) return true;
  if (/^\d/.test(text)) return madeOf(text.replace(/^\d+/, ''), pieces) || run(text, pieces);
  if (!pieces) return false;
  for (let n = text.length; n >= 3; n--) if (WORDS.has(text.slice(0, n)) && madeOf(text.slice(n), pieces - 1)) return true;
  return run(text, pieces);
}
const run = (text: string, pieces: number) => { for (let n = text.length; n >= 5; n--) if (ROWS.some((r) => r.includes(text.slice(0, n)))) return pieces > 0 && madeOf(text.slice(n), pieces - 1); return false; };

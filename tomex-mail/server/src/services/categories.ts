/** Social mail stays in the Inbox. The category only says which tab it also appears under. */
import type { Queryable } from '../db/index.ts';

export type Category = 'primary' | 'social';

/** Domains the big social services send notifications from. Subdomains count. */
const SOCIAL = new Set(`facebook.com facebookmail.com instagram.com threads.net twitter.com x.com linkedin.com tiktok.com pinterest.com reddit.com redditmail.com
snapchat.com discord.com discordapp.com whatsapp.com telegram.org youtube.com twitch.tv tumblr.com quora.com nextdoor.com meetup.com strava.com
bsky.app mastodon.social vk.com wechat.com line.me viber.com goodreads.com letterboxd.com flickr.com vimeo.com soundcloud.com`.split(/\s+/));

/** Sign-in codes and security warnings are wanted at once, even from a social service, so they stay Primary. */
const ACCOUNT = /\b(?:code|passcode|password|verif(?:y|ication)|confirm(?:ation)?|security|log[- ]?in|sign[- ]?in|receipt|invoice|payment|suspended|deactivat\w*)\b/i;

const isSocial = (domain: string) => { const parts = domain.split('.'); return parts.some((_, i) => i < parts.length - 1 && SOCIAL.has(parts.slice(i).join('.'))); };

export async function categoryFor(q: Queryable, userId: string, sender: string, subject: string): Promise<Category> {
  const [choice] = await q.query('select category from category_choices where user_id = $1 and address = $2', [userId, sender]);
  if (choice) return choice.category;
  return isSocial(sender.slice(sender.lastIndexOf('@') + 1)) && !ACCOUNT.test(subject) ? 'social' : 'primary';
}

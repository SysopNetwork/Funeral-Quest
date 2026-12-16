// 26.11.25.9 11:12PM
/**
 * Mail, announcements and rankings - ports of commands_send_mail.cpp + send_packet_mail
 * (broadcast.cpp), command_announcement (commands_news.cpp) and commands_rankings.cpp
 * (DOCS/GAMEPLAY.MD §12.1, §12.2, §12.6).
 */
import type { GameApi, Handler, Next } from './game.js';
import { cleanText } from './playertext.js';
import { SceneBuilder } from './scene.js';

export const LETTER_MAX = 2000;
export const ANNOUNCEMENT_MAX = 500;

/** Quote a letter for a reply: previous quoted lines are dropped, the rest prefixed with ">". */
export function quoteLetter(body: string): string {
  const own = body.split('\n').filter((l) => !l.startsWith('>'));
  while (own.length > 0 && own[own.length - 1]!.trim() === '') own.pop();
  return `${own.map((l) => `>${l}`).join('\n')}\n\n`;
}

export function commsHandlers(api: GameApi): Record<string, Handler> {
  const mailBase = (text: string): SceneBuilder => new SceneBuilder('Mail', text).pictures('flash/places/desk.swf');

  const mail: Handler = async () => ({
    scene: mailBase('').ask('player', '`$Who would you like to write to? (enter full or partial name)', 'mail_to'),
    screen: 'mail',
  });
  const mailTo: Handler = async (ctx, _arg, req) => {
    if (req.playerId == null) return api.desk(ctx);
    const to = await ctx.s.getPlayer(req.playerId);
    if (!to || to.status !== 'active') return { scene: mailBase('`$Sorry, nobody by that name lives around here!').button('Continue', 'desk'), screen: 'mail' };
    return {
      scene: mailBase('').ask('text', `\`$Write your letter to \`w${to.displayName}\`$.`, 'mail_send', { maxLength: LETTER_MAX }),
      screen: 'mail', data: { mailTo: to.id },
    };
  };
  const reply: Handler = async (ctx, arg) => {
    const to = await ctx.s.getPlayer(Number(arg));
    if (!to || to.status !== 'active') return { scene: mailBase('`$Sorry, nobody by that name lives around here!').button('Continue', 'desk'), screen: 'mail' };
    const quote = (ctx.enc?.data.replyQuote as string | undefined) ?? '';
    return {
      scene: mailBase('').ask('text', `\`$Write your reply to \`w${to.displayName}\`$.`, 'mail_send', { maxLength: LETTER_MAX, initial: quote }),
      screen: 'mail', data: { mailTo: to.id },
    };
  };
  const send: Handler = async (ctx, _arg, req) => {
    const toId = ctx.enc?.data.mailTo as number | undefined;
    if (toId === undefined || req.text === undefined) return api.desk(ctx);
    // Letters are private: no swear filter (the original only filtered public text).
    const body = await cleanText(ctx, req.text, LETTER_MAX, { multiline: true, filter: false });
    if (body === '') return api.desk(ctx);
    const to = await ctx.s.getPlayer(toId);
    if (!to || to.status !== 'active') return { scene: mailBase('`$Can\'t email, player doesn\'t exist?').button('Continue', 'desk'), screen: 'mail' };
    await ctx.s.addMail(ctx.me.id, to.id, body);
    await ctx.s.enqueue(to.id, [
      { type: 'text', text: `\`$You have received a letter from \`w${ctx.me.displayName}\`$:\n\n${body}` },
      { type: 'mail', fromId: ctx.me.id, fromName: ctx.me.displayName, quote: quoteLetter(body) },
    ], 'high');
    ctx.events.chatTo(to.id, 'You have mail waiting for you at your parlor.');
    return { scene: mailBase(`\`$Your letter to \`w${to.displayName}\`$ is on its way.`).button('Continue', 'desk'), screen: 'mail' };
  };

  const announce: Handler = async () => ({
    scene: new SceneBuilder('News', '').ask('text', 'Please enter your text.', 'announce_send', { maxLength: ANNOUNCEMENT_MAX }),
    screen: 'news',
  });
  const announceSend: Handler = async (ctx, _arg, req) => {
    const text = await cleanText(ctx, req.text ?? '', ANNOUNCEMENT_MAX, { multiline: true });
    if (text !== '') {
      await ctx.s.addNews(ctx.state.gameAge, 'front', `\`8${ctx.me.displayName} of ${ctx.me.parlorName} makes an announcement:\`6\r\n`, ctx.me.id);
      await ctx.s.addNews(ctx.state.gameAge, 'front', `${text}\r\n\r\n`, ctx.me.id);
    }
    return api.news(ctx, ctx.state.gameAge);
  };

  const rankings: Handler = async (ctx): Promise<Next> => ({
    scene: new SceneBuilder('Rankings', '', 'rankings').rankings(await ctx.s.rankings(true)).button('Back', 'desk'),
    screen: 'rankings',
  });

  return { mail, mail_to: mailTo, mail_reply: reply, mail_send: send, announce, announce_send: announceSend, rankings };
}


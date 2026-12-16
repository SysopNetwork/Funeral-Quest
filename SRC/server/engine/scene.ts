// 26.11.25.9 11:12PM
/**
 * Builds Scenes and records the actions they offer. Every button gets a fresh single-use
 * token; the engine accepts only tokens from the scene it last sent (see ARCHITECTURE §3.2).
 */
import type { BattleMeters, Button, InputRequest, NewsPage, RankingRow, Scene, StatusBar } from '../../shared/protocol.js';
import { parseRichText } from '../../shared/richtext.js';
import { newActionToken } from '../security/tokens.js';
import type { Offer, Player } from './model.js';

export function statusOf(p: Player): StatusBar {
  return { turns: p.turns, bpToday: p.bpToday, bpTotal: p.bpTotal, luck: p.luck, tags: { ...p.tags } };
}

export class SceneBuilder {
  readonly offers: Record<string, Offer> = {};
  private readonly buttons: Button[] = [];
  private input: InputRequest | undefined;
  private picture: string | undefined;
  private background: string | undefined;
  private customer: Scene['customer'];
  private news: NewsPage | undefined;
  private notice: string | undefined;
  private description: string | undefined;
  private rankingRows: RankingRow[] | undefined;
  private meters: BattleMeters | undefined;
  private statusLine: string | undefined;

  constructor(private readonly location: string, private text: string, private readonly kind: Scene['kind'] = 'scene') {}

  /** Replace the main text (for screens that build their text while adding buttons). */
  setText(text: string): this {
    this.text = text;
    return this;
  }

  described(text: string): this {
    this.description = text;
    return this;
  }

  status(line: string): this {
    this.statusLine = line;
    return this;
  }

  button(label: string, action: string, arg?: string | number): this {
    const token = newActionToken();
    this.offers[token] = arg === undefined ? { action } : { action, arg };
    this.buttons.push({ label, token });
    return this;
  }

  ask(type: InputRequest['type'], prompt: string, action: string, opts: { initial?: string; maxLength?: number; arg?: string | number } = {}): this {
    const token = newActionToken();
    this.offers[token] = opts.arg === undefined ? { action } : { action, arg: opts.arg };
    this.input = { type, prompt: parseRichText(prompt), token };
    if (opts.initial !== undefined) this.input.initial = opts.initial;
    if (opts.maxLength !== undefined) this.input.maxLength = opts.maxLength;
    return this;
  }

  pictures(picture?: string | null, background?: string | null): this {
    if (picture) this.picture = picture;
    if (background) this.background = background;
    return this;
  }

  customerPanel(mood: string, income: string): this {
    this.customer = { mood, income };
    return this;
  }

  newsPage(page: NewsPage): this {
    this.news = page;
    return this;
  }

  rankings(rows: RankingRow[]): this {
    this.rankingRows = rows;
    return this;
  }

  battle(me: BattleMeters['me'], him: BattleMeters['him']): this {
    this.meters = { me, him };
    return this;
  }

  withNotice(notice: string): this {
    this.notice = notice;
    return this;
  }

  build(player: Player): Scene {
    const scene: Scene = {
      kind: this.kind,
      location: this.location,
      text: parseRichText(this.text),
      buttons: this.buttons,
      status: statusOf(player),
    };
    if (this.picture) scene.picture = this.picture;
    if (this.background) scene.background = this.background;
    if (this.customer) scene.customer = this.customer;
    if (this.input) scene.input = this.input;
    if (this.news) scene.news = this.news;
    if (this.notice) scene.notice = this.notice;
    if (this.description) scene.description = parseRichText(this.description);
    if (this.statusLine) scene.statusLine = this.statusLine;
    if (this.rankingRows) scene.rankings = this.rankingRows;
    if (this.meters) scene.battle = this.meters;
    return scene;
  }
}

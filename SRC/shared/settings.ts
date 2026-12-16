// 26.11.26.8 01:32AM
/**
 * Settings registry - the single list of every operator-adjustable option.
 *
 * Design rule: every option is admin-configurable so each game operator
 * can tune their own server. Defaults reproduce the ORIGINAL game exactly (source cited per
 * entry) unless the entry says otherwise. The admin panel renders its forms from this table,
 * the server validates writes against it, and values live in the `settings` DB table.
 *
 * Deployment-level values (DB credentials, port, secrets) are NOT here - they live in .env.
 */

export type SettingType = 'int' | 'float' | 'bool' | 'string' | 'text' | 'time' | 'timezone' | 'enum';

export type SettingCategory =
  | 'server'
  | 'maintenance'
  | 'accounts'
  | 'turns'
  | 'events'
  | 'negotiation'
  | 'rewards'
  | 'yangs'
  | 'store'
  | 'bank'
  | 'university'
  | 'parlors'
  | 'arson'
  | 'chat'
  | 'tournament';

interface Base<T> {
  key: string;
  category: SettingCategory;
  label: string;
  help: string;
  default: T;
  /** Where the default comes from in the original source, or "new" for modern-only options. */
  source: string;
}

export type SettingDef =
  | (Base<number> & { type: 'int' | 'float'; min: number; max: number })
  | (Base<boolean> & { type: 'bool' })
  | (Base<string> & { type: 'string' | 'text'; maxLength: number })
  | (Base<string> & { type: 'time' })
  | (Base<string> & { type: 'timezone' })
  | (Base<string> & { type: 'enum'; options: readonly string[] });

export type SettingValue = number | boolean | string;

const int = (key: string, category: SettingCategory, label: string, def: number, min: number, max: number, source: string, help: string): SettingDef =>
  ({ key, category, label, type: 'int', default: def, min, max, source, help });
const float = (key: string, category: SettingCategory, label: string, def: number, min: number, max: number, source: string, help: string): SettingDef =>
  ({ key, category, label, type: 'float', default: def, min, max, source, help });
const bool = (key: string, category: SettingCategory, label: string, def: boolean, source: string, help: string): SettingDef =>
  ({ key, category, label, type: 'bool', default: def, source, help });

export const SETTINGS: readonly SettingDef[] = [
  // ── Server / access ──────────────────────────────────────────────────────────
  { key: 'server.name', category: 'server', label: 'Server name', type: 'string', maxLength: 80, default: 'Funeral Quest', source: 'new (original license game name)', help: 'Shown on the logon screen and in the browser title.' },
  { key: 'server.logonMessage', category: 'server', label: 'Logon message', type: 'text', maxLength: 500, default: '', source: 'glo.st_news', help: 'Optional message shown to everyone on the logon screen. Color codes allowed.' },
  { key: 'server.adminEmail', category: 'server', label: 'Admin contact email', type: 'string', maxLength: 254, default: '', source: 'glo.st_admin_email', help: 'Public contact address shown to players. Leave blank to hide.' },
  int('server.maxPlayers', 'server', 'Maximum players', 800, 1, 1_000_000, 'sys.i_max_players', 'New sign-ups are refused once this many active players exist.'),
  int('server.maxOnline', 'server', 'Maximum players online at once', 0, 0, 100_000, 'sys.i_max_online', '0 means no limit.'),
  int('server.idleKickMinutes', 'server', 'Idle logout (minutes)', 4, 1, 1440, 'sys.i_player_kick_minutes', 'Logged-in players are signed out after this long without activity. Any sale in progress is completed for them, as in the original.'),
  bool('server.onePlayerPerIp', 'server', 'One player per IP address per day', false, 'sys.b_ip_check (original default: on)', 'The original rule, off by default here: modern mobile and carrier networks share IP addresses, so it blocks innocent players. Individual accounts can be exempted in the player editor.'),
  int('server.loginMaxFailures', 'server', 'Failed logons before a pause', 10, 0, 1000, 'new (security baseline; the original had no limit)', 'After this many wrong passwords for one logon name (or admin username), from any address, that name must wait before trying again. 0 turns it off. Unknown names are counted the same way, so the pause never reveals which names exist.'),
  int('server.loginPauseMinutes', 'server', 'Logon pause (minutes)', 15, 1, 1440, 'new (security baseline)', 'How long failed logons are remembered, and how long a paused logon name waits.'),
  bool('server.swearFilter', 'server', 'Swear filter on public text', true, 'sys.b_swear_filter', 'Replaces words from the word filter list in chat, announcements, names and mail.'),
  bool('server.publicRankings', 'server', 'Public rankings page', true, 'new (original wrote rankings.htm)', 'Lets visitors see the rankings without logging in.'),

  // ── Daily maintenance ("cleanup") ─────────────────────────────────────────────
  { key: 'maint.timeOfDay', category: 'maintenance', label: 'Daily maintenance time', type: 'time', default: '00:00', source: 'maint.cpp (original: local midnight)', help: 'When the game day advances (24-hour HH:MM, in the game time zone). Turns refresh and daily limits reset at each player\'s first visit after this.' },
  { key: 'maint.timeZone', category: 'maintenance', label: 'Game time zone', type: 'timezone', default: 'UTC', source: 'new (original used the host PC clock)', help: 'IANA time zone name, for example America/Chicago. Daylight saving time is handled automatically.' },
  int('maint.inactiveDays', 'maintenance', 'Close inactive parlors after (days)', 15, 1, 3650, 'sys.i_inactive_days', 'Players who have not logged on for longer than this "close shop and leave town".'),
  bool('maint.closeZeroBp', 'maintenance', 'Close parlors with 0 total BP at maintenance', true, 'sys.b_maint_delete', 'Offline players who never earned a Bury Point are closed at each maintenance.'),

  // ── Accounts ─────────────────────────────────────────────────────────────────
  int('accounts.nameChangeCostGold', 'accounts', 'Name change cost (gold tags)', 1, 0, 1000, 'glo.i_name_change_cost', '0 disables name changes.'),
  int('accounts.startingLuck', 'accounts', 'Starting luck', 50, 1, 100, 'glo.i_starting_luck', ''),
  int('accounts.startingHp', 'accounts', 'Starting hitpoints', 10, 1, 10_000, 'glo.i_starting_hp', ''),
  int('accounts.startingStrength', 'accounts', 'Starting strength', 3, 1, 10_000, 'glo.i_starting_strength', ''),
  int('accounts.startingTagsWood', 'accounts', 'Starting wood tags', 0, 0, 10_000, 'glo.i_starting_wood (setting existed, assignment commented out → effectively 0)', 'The original had a setting of 5 that was never applied; 0 reproduces the shipped game.'),
  int('accounts.startingTagsSilver', 'accounts', 'Starting silver tags', 0, 0, 10_000, 'glo.i_starting_silver (effectively 0)', ''),
  int('accounts.startingTagsGold', 'accounts', 'Starting gold tags', 0, 0, 10_000, 'glo.i_starting_gold (effectively 0)', ''),
  int('accounts.startingPlots', 'accounts', 'Starting plots', 0, 0, 10_000, 'glo.i_starting_plots (effectively 0)', ''),

  // ── Turns ────────────────────────────────────────────────────────────────────
  int('turns.perDay', 'turns', 'Turns per day', 15, 1, 1000, 'glo.i_turns_per_day', 'Customers a player can see each day, before hearse bonuses.'),

  // ── Events while waiting for customers ───────────────────────────────────────
  float('events.normalOdds', 'events', 'Chance of a special event', 0.08, 0, 1, 'C_F_DEFAULT_NORMAL_ODDS', 'Per "wait for customer". Special events cost no turn.'),
  float('events.riskOdds', 'events', 'Chance of a risk event', 0.08, 0, 1, 'C_F_DEFAULT_LUCK_ODDS', 'Per "wait for customer". Risk events cost no turn.'),
  float('events.scriptOdds', 'events', 'Chance of a scripted event (arson/bonus tag)', 0.05, 0, 1, 'C_F_DEFAULT_SCRIPT_ODDS', 'Per "wait for customer". Costs no turn.'),
  int('events.riskBp', 'events', 'Bury Points won or lost on a risk', 50, 0, 1_000_000, 'glo.i_risk', ''),
  int('events.riskSafeBpMin', 'events', 'Safe-choice reward minimum (BP)', 4, 0, 1_000_000, 'command_risk_accept random_range(4,10)', ''),
  int('events.riskSafeBpMax', 'events', 'Safe-choice reward maximum (BP)', 10, 0, 1_000_000, 'command_risk_accept random_range(4,10)', ''),

  // ── Negotiation ──────────────────────────────────────────────────────────────
  int('negotiation.priceWood', 'negotiation', 'Wood casket price ($)', 800, 1, 10_000_000, 'C_COFFIN_WOOD_PRICE', ''),
  int('negotiation.priceSilver', 'negotiation', 'Silver casket price ($)', 2600, 1, 10_000_000, 'C_COFFIN_SILVER_PRICE', ''),
  int('negotiation.priceGold', 'negotiation', 'Gold casket price ($)', 5300, 1, 10_000_000, 'C_COFFIN_GOLD_PRICE', ''),
  float('negotiation.bpPerDollar', 'negotiation', 'Bury Points per dollar of the bill', 0.0064, 0, 1, 'command_complicated_finish', 'BP = floor(bill × this).'),
  int('negotiation.perfectSaleBonus', 'negotiation', 'Perfect sale bonus (BP)', 200, 0, 1_000_000, 'command_complicated_finish', 'When the bill equals the customer\'s exact limit.'),
  int('negotiation.greatTradeBonus', 'negotiation', 'Great trade bonus (BP)', 25, 0, 1_000_000, 'glo.i_trade_bonus', 'Within the "close" range of the limit; the "very close" range adds 10 more.'),
  int('negotiation.closeRange', 'negotiation', 'Close range ($)', 100, 0, 10_000_000, 'command_complicated_finish i_closeness', 'Half of this is the "very close" range.'),
  int('negotiation.walkoutBpMin', 'negotiation', 'Walk-out bonus to the rival (min BP)', 5, 0, 1_000_000, 'leave_pissed 5+random(5)', 'A customer who storms out goes to a random rival, who earns this.'),
  int('negotiation.walkoutBpMax', 'negotiation', 'Walk-out bonus to the rival (max BP)', 9, 0, 1_000_000, 'leave_pissed 5+random(5)', ''),
  int('negotiation.tvSaleThreshold', 'negotiation', 'TV reports sales above (BP)', 69, 0, 1_000_000, 'command_complicated_finish', ''),

  // ── Daily rewards ────────────────────────────────────────────────────────────
  int('rewards.topBonusBp', 'rewards', 'Top parlor / top seller BP bonus', 20, 0, 1_000_000, 'glo.i_bonus_exp', 'Second place gets half, third a quarter.'),
  int('rewards.topBonusLuck', 'rewards', 'Top parlor / top seller luck bonus', 25, 0, 100, 'glo.i_bonus_luck', ''),

  // ── Yang's ───────────────────────────────────────────────────────────────────
  int('yangs.deliveriesPerDay', 'yangs', 'Deliveries per day', 1, 0, 1000, 'glo.i_yangs_per_day', 'Shared between Lucky Sparrow and Cursed Tiger.'),
  int('yangs.dragonCostBp', 'yangs', 'Lucky Dragon cost (today\'s BP)', 5, 0, 1_000_000, 'command_yangs_number_4', ''),
  int('yangs.dragonLuck', 'yangs', 'Lucky Dragon luck gain', 10, 0, 100, 'command_yangs_number_4', ''),
  int('yangs.dragonMaxLuck', 'yangs', 'Lucky Dragon only below luck', 40, 1, 101, 'command_yangs_number_4', ''),
  int('yangs.sparrowCostBp', 'yangs', 'Lucky Sparrow cost (today\'s BP)', 20, 0, 1_000_000, 'cls_yangs', ''),
  int('yangs.sparrowLuck', 'yangs', 'Lucky Sparrow luck given', 5, 0, 100, 'cls_yangs', ''),
  int('yangs.tigerCostBp', 'yangs', 'Cursed Tiger cost (today\'s BP)', 20, 0, 1_000_000, 'command_yangs_dev', ''),
  int('yangs.tigerLuck', 'yangs', 'Cursed Tiger luck removed', 10, 0, 100, 'command_yangs_dev', ''),

  // ── Di-Mart (hearse prices live in the content_vehicles table) ───────────────
  int('store.lockpickGold', 'store', 'Lockpick price (gold tags)', 1, 0, 100_000, 'store_supplies.c', ''),
  int('store.padlockGold', 'store', 'Heavy padlock price (gold tags)', 6, 0, 100_000, 'store_security.c', ''),
  int('store.smokeDetectorGold', 'store', 'Smoke detector price (gold tags)', 8, 0, 100_000, 'store_security.c', ''),
  int('store.safeGold', 'store', 'Safe price (gold tags)', 6, 0, 100_000, 'store_security.c', ''),

  // ── Bank ─────────────────────────────────────────────────────────────────────
  int('bank.valueWood', 'bank', 'Exchange value of a wood tag', 1, 1, 1000, 'C_WOOD_EXCHANGE_VALUE', ''),
  int('bank.valueSilver', 'bank', 'Exchange value of a silver tag', 2, 1, 1000, 'C_SILVER_EXCHANGE_VALUE', ''),
  int('bank.valueGold', 'bank', 'Exchange value of a gold tag', 4, 1, 1000, 'C_GOLD_EXCHANGE_VALUE', ''),

  // ── Spirit University ────────────────────────────────────────────────────────
  int('university.psyBaseGold', 'university', 'PSY class base cost (gold)', 4, 0, 100_000, 'get_psych_cost 4+psych*2', ''),
  int('university.psyPerLevelGold', 'university', 'PSY class cost per level (gold)', 2, 0, 100_000, 'get_psych_cost', ''),
  float('university.peCostPerHp', 'university', 'PE class cost per max hitpoint (gold)', 1.2, 0, 1000, 'get_hp_cost', 'Cost = floor(max HP × this).'),
  int('university.peHpMin', 'university', 'PE hitpoint gain (min)', 4, 0, 10_000, 'command_spirit_hp', ''),
  int('university.peHpMax', 'university', 'PE hitpoint gain (max)', 5, 0, 10_000, 'command_spirit_hp', ''),
  int('university.stCostPerStrength', 'university', 'ST class cost per strength (gold)', 3, 0, 100_000, 'get_strength_cost', ''),

  // ── Rival parlors & battle ───────────────────────────────────────────────────
  int('parlors.visitsPerDay', 'parlors', 'Parlor visits per day', 2, 0, 1000, 'glo.i_visits_per_day', ''),
  int('parlors.stealMax', 'parlors', 'Most tags taken by a sneak theft', 3, 0, 1000, 'command_comp_steal', ''),
  int('parlors.battleStealMax', 'parlors', 'Most tags taken after winning a fight', 4, 0, 1000, 'somebody_died', ''),
  int('parlors.lockpickDamageMin', 'parlors', 'Padlock damage per pick (min)', 5, 0, 100, 'CommandPickLock', ''),
  int('parlors.lockpickDamageMax', 'parlors', 'Padlock damage per pick (max)', 10, 0, 100, 'CommandPickLock', ''),
  float('parlors.winBpPercent', 'parlors', 'Attacker win: BP gained (% of loser total)', 2, 0, 100, 'figure_battle_bp 0.02', ''),
  float('parlors.winBpLossPercent', 'parlors', 'Attacker win: loser loses (% of total)', 1, 0, 100, 'figure_battle_bp 0.01', ''),
  float('parlors.defenseBpPercent', 'parlors', 'Self-defense win: BP gained (% of attacker total)', 1, 0, 100, 'figure_battle_bp 0.01', ''),
  float('parlors.defenseBpLossPercent', 'parlors', 'Self-defense win: attacker loses (% of total)', 0.5, 0, 100, 'figure_battle_bp 0.005', ''),
  bool('parlors.disconnectLosesBattle', 'parlors', 'Disconnecting mid-battle counts as a loss', false, 'online_delete_guy (rule written by Seth, commented out)', 'Off reproduces the shipped game: a player who drops out of a fight just escapes. On enables Seth\'s disabled rule: the attacker faints and loses.'),

  // ── Arson ────────────────────────────────────────────────────────────────────
  int('arson.costGold', 'arson', 'Arson cost (gold tags)', 6, 0, 100_000, 'arson.c i_tag_cost', ''),
  float('arson.smokeDetectorSaveChance', 'arson', 'Smoke detector stops the fire (chance)', 0.8, 0, 1, 'arson.c RandomRange(1,10) > 2', ''),
  float('arson.plotsBurnedFraction', 'arson', 'Fraction of plots burned', 0.05, 0, 1, 'arson.c f_burned_graves *= 0.05', ''),
  int('arson.alarmRewardGold', 'arson', 'Gold tags awarded when a smoke detector saves the parlor', 3, 0, 100_000, 'arson.c HandleFireAlarm', ''),

  // ── Cafe chat ────────────────────────────────────────────────────────────────
  int('chat.tagsReceivablePerDay', 'chat', 'Tags a player can receive per day via /give', 1, 0, 1000, 'glo.i_tags_recievable_per_day', '0 disables tag giving.'),
  int('chat.maxMessageLength', 'chat', 'Maximum chat message length', 300, 10, 2000, 'new (original 2000-character request limit)', ''),

  // ── Tournament ───────────────────────────────────────────────────────────────
  bool('tournament.enabled', 'tournament', 'Tournament mode', false, 'glo.b_tourn_active', 'When on, the game declares a winner after the set number of days, records them in the Book of Deeds, and resets automatically.'),
  int('tournament.days', 'tournament', 'Tournament length (days)', 30, 1, 3650, 'glo.i_tourn_days', ''),
];

const BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));

export function getSettingDef(key: string): SettingDef | undefined {
  return BY_KEY.get(key);
}

export function defaultSettings(): Record<string, SettingValue> {
  return Object.fromEntries(SETTINGS.map((s) => [s.key, s.default]));
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export type ValidationResult = { ok: true; value: SettingValue } | { ok: false; error: string };

/** Validate (and normalize) a value an admin wants to store. */
export function validateSetting(key: string, value: unknown): ValidationResult {
  const def = BY_KEY.get(key);
  if (!def) return { ok: false, error: `Unknown setting "${key}".` };
  switch (def.type) {
    case 'int':
    case 'float': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, error: `${def.label} must be a number.` };
      if (def.type === 'int' && !Number.isInteger(value)) return { ok: false, error: `${def.label} must be a whole number.` };
      if (value < def.min || value > def.max) return { ok: false, error: `${def.label} must be between ${def.min} and ${def.max}.` };
      return { ok: true, value };
    }
    case 'bool':
      return typeof value === 'boolean' ? { ok: true, value } : { ok: false, error: `${def.label} must be on or off.` };
    case 'string':
    case 'text':
      if (typeof value !== 'string') return { ok: false, error: `${def.label} must be text.` };
      if (value.length > def.maxLength) return { ok: false, error: `${def.label} is limited to ${def.maxLength} characters.` };
      return { ok: true, value };
    case 'time':
      return typeof value === 'string' && TIME_RE.test(value)
        ? { ok: true, value }
        : { ok: false, error: `${def.label} must be a 24-hour time like 00:00 or 23:30.` };
    case 'timezone':
      return typeof value === 'string' && isValidTimeZone(value)
        ? { ok: true, value }
        : { ok: false, error: `${def.label} must be an IANA time zone such as America/Chicago.` };
    case 'enum':
      return typeof value === 'string' && def.options.includes(value)
        ? { ok: true, value }
        : { ok: false, error: `${def.label} must be one of: ${def.options.join(', ')}.` };
  }
}

/** Cross-field rules that single-value validation cannot express. Returns error messages. */
export function validateSettingsSet(values: Record<string, SettingValue>): string[] {
  const errors: string[] = [];
  const pairs: Array<[string, string]> = [
    ['events.riskSafeBpMin', 'events.riskSafeBpMax'],
    ['negotiation.walkoutBpMin', 'negotiation.walkoutBpMax'],
    ['university.peHpMin', 'university.peHpMax'],
    ['parlors.lockpickDamageMin', 'parlors.lockpickDamageMax'],
  ];
  for (const [lo, hi] of pairs) {
    if ((values[lo] as number) > (values[hi] as number)) {
      errors.push(`${getSettingDef(lo)!.label} cannot be greater than ${getSettingDef(hi)!.label}.`);
    }
  }
  if ((values['negotiation.priceWood'] as number) >= (values['negotiation.priceSilver'] as number) ||
      (values['negotiation.priceSilver'] as number) >= (values['negotiation.priceGold'] as number)) {
    errors.push('Casket prices must increase: wood < silver < gold.');
  }
  const odds = (values['events.normalOdds'] as number);
  if (odds >= 1) errors.push('Chance of a special event must be below 1, or customers never arrive.');
  return errors;
}

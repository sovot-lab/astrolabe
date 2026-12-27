import type { AstrolabeDocument, FlatComponent, NpcShopProfile } from '@astrolabe/core';
import { createItemsFromSpec, type SimInventoryItem } from './itemMatch.ts';
import type { SimulationEventRecord } from './types.ts';

export interface ActiveShopItemView {
  id: string;
  name: string;
  description?: string;
  priceGold: number;
  remainingStock: number | null;
  canAfford: boolean;
  inStock: boolean;
  canBuy: boolean;
}

export interface ActiveShopState {
  npcNodeId: string;
  npcName: string;
  shopName: string;
  playerGold: number;
  unlocked: boolean;
  lockedReason?: string;
  items: ActiveShopItemView[];
}

export interface ShopEvalState {
  collectedKeys: ReadonlySet<string>;
  completedBeats: ReadonlySet<string>;
  playerGold: number;
  purchasedShopCounts: ReadonlyMap<string, number>;
}

export interface ShopEffectContext {
  elapsedSec: number;
  playerGold: number;
  collectedKeys: ReadonlySet<string>;
  beatsFor: (doc: AstrolabeDocument) => ReadonlySet<string>;
  purchasedShopCounts: Map<string, number>;
  inventory: SimInventoryItem[];
  eventLog: SimulationEventRecord[];
  messages: string[];
  activeShop: ActiveShopState | null;
  setMessage: (text: string, durationSec?: number) => void;
}

export interface ShopPurchaseResult {
  ok: boolean;
  message: string;
  itemName?: string;
  priceGold?: number;
}

/** Checks whether a merchant shop's unlock key and beat requirements are satisfied. */
export function checkShopUnlocked(
  shop: NpcShopProfile,
  collectedKeys: ReadonlySet<string>,
  completedBeats: ReadonlySet<string>,
): { unlocked: boolean; lockedReason?: string } {
  if (shop.unlockKeyId && !collectedKeys.has(shop.unlockKeyId)) {
    return { unlocked: false, lockedReason: shop.lockedMessage ?? `Requires key '${shop.unlockKeyId}'` };
  }
  if (shop.unlockBeatId && !completedBeats.has(shop.unlockBeatId)) {
    return { unlocked: false, lockedReason: shop.lockedMessage ?? `Requires objective '${shop.unlockBeatId}'` };
  }
  return { unlocked: true };
}

/** Builds a Walk Mode shop overlay view for an NPC carrying a shopProfile. */
export function buildActiveShopState(
  npcNodeId: string,
  profile: NonNullable<FlatComponent['npcProfile']>,
  state: ShopEvalState,
): ActiveShopState | null {
  const shop = profile.shopProfile;
  if (!shop) return null;
  const gate = checkShopUnlocked(shop, state.collectedKeys, state.completedBeats);
  const items: ActiveShopItemView[] = shop.stock.map((item) => {
    const sold = state.purchasedShopCounts.get(`${npcNodeId}:${item.id}`) ?? 0;
    const remainingStock = item.stockCount !== undefined ? Math.max(0, item.stockCount - sold) : null;
    const inStock = remainingStock === null || remainingStock > 0;
    const canAfford = state.playerGold >= item.priceGold;
    return {
      id: item.id,
      name: item.name,
      ...(item.description ? { description: item.description } : {}),
      priceGold: item.priceGold,
      remainingStock,
      canAfford,
      inStock,
      canBuy: gate.unlocked && inStock && canAfford,
    };
  });
  return {
    npcNodeId,
    npcName: profile.name,
    shopName: shop.shopName,
    playerGold: state.playerGold,
    unlocked: gate.unlocked,
    ...(gate.lockedReason ? { lockedReason: gate.lockedReason } : {}),
    items,
  };
}

/** Purchases one item from the currently active merchant shop, deducting gold and adding it to inventory. */
export function purchaseShopItem(
  doc: AstrolabeDocument,
  ctx: ShopEffectContext,
  itemId: string,
): ShopPurchaseResult {
  const active = ctx.activeShop;
  if (!active) return { ok: false, message: 'No shop is open.' };
  const npcNode = doc.nodes[active.npcNodeId];
  const flat = npcNode?.components.find((c) => c.kind === 'flat') as FlatComponent | undefined;
  const profile = flat?.npcProfile;
  const shop = profile?.shopProfile;
  if (!profile || !shop) {
    ctx.activeShop = null;
    return { ok: false, message: 'Merchant is unavailable.' };
  }
  const gate = checkShopUnlocked(shop, ctx.collectedKeys, ctx.beatsFor(doc));
  if (!gate.unlocked) {
    const msg = gate.lockedReason ?? `${shop.shopName} is locked.`;
    ctx.setMessage(msg, 4.0);
    return { ok: false, message: msg };
  }
  const item = shop.stock.find((s) => s.id === itemId);
  if (!item) return { ok: false, message: `Unknown item '${itemId}'.` };
  const key = `${active.npcNodeId}:${item.id}`;
  const sold = ctx.purchasedShopCounts.get(key) ?? 0;
  if (item.stockCount !== undefined && sold >= item.stockCount) {
    const msg = `${item.name} is sold out.`;
    ctx.setMessage(msg, 3.5);
    return { ok: false, message: msg };
  }
  if (ctx.playerGold < item.priceGold) {
    const msg = `Need ${item.priceGold}g for ${item.name} (have ${ctx.playerGold}g).`;
    ctx.setMessage(msg, 3.5);
    return { ok: false, message: msg };
  }

  ctx.playerGold -= item.priceGold;
  ctx.purchasedShopCounts.set(key, sold + 1);
  const created = createItemsFromSpec(item.itemSpec, `shop:${active.npcNodeId}:${item.id}:${sold + 1}`);
  ctx.inventory.push(...created);
  const msg = `Bought ${item.name} for ${item.priceGold}g (${ctx.playerGold}g left).`;
  ctx.setMessage(msg, 4.0);
  ctx.messages.push(msg);
  ctx.eventLog.push({
    timeSec: Number(ctx.elapsedSec.toFixed(3)),
    event: 'shop',
    nodeId: active.npcNodeId,
    value: `buy:${item.id}:${item.priceGold}g`,
  });
  ctx.activeShop = buildActiveShopState(active.npcNodeId, profile, {
    collectedKeys: ctx.collectedKeys,
    completedBeats: ctx.beatsFor(doc),
    playerGold: ctx.playerGold,
    purchasedShopCounts: ctx.purchasedShopCounts,
  });
  return { ok: true, message: msg, itemName: item.name, priceGold: item.priceGold };
}

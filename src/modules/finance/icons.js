import {
  ShoppingBasket, Coffee, Repeat, Receipt, KeyRound, Fuel, Plane, HeartPulse, ShoppingBag,
  Hammer, Send, Briefcase, Clock, Undo2, TrendingUp, ArrowDownLeft, ArrowLeftRight,
  CircleDashed, Tag, CreditCard,
} from 'lucide-react';

/** Each category's icon (categories.js); one you added has a tag. */
const ICONS = {
  groceries: ShoppingBasket, food: Coffee, subscriptions: Repeat, bills: Receipt, rent: KeyRound,
  transport: Fuel, travel: Plane, health: HeartPulse, shopping: ShoppingBag, home: Hammer,
  transfers: Send, salary: Briefcase, allowance: Clock, refund: Undo2, returns: TrendingUp,
  income: ArrowDownLeft, own: ArrowLeftRight, cardpay: CreditCard, other: CircleDashed,
};
export const iconOf = (id) => ICONS[id] || Tag;

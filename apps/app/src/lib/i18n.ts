/**
 * Every visible string in the app. `{name}` style placeholders are filled by t().
 * Product names, dealer names and other data from HQ are shown as entered.
 */
const DICT = {
  // Shell
  'nav.home': 'Home',
  'nav.wallet': 'Wallet',
  'nav.store': 'Life Store',
  'nav.kawach': 'Kawach',
  'nav.activity': 'Activity',
  'common.loading': 'Loading…',
  'common.retry': 'Try again',
  'common.pts': 'Pts',
  'common.points': 'points',
  'common.signOut': 'Sign out',
  'common.close': 'Close',
  'common.back': 'Back',
  'common.cancel': 'Cancel',
  'common.offline': 'Cannot reach Orion right now. Check your internet and try again.',

  // Login
  'login.title': 'Welcome to Orion Paints',
  'login.subtitle': 'Sign in with your registered mobile number',
  'login.phone': 'Mobile number',
  'login.sendOtp': 'Send OTP',
  'login.otp': 'Enter the 6-digit OTP',
  'login.otpSent': 'OTP sent to {phone}',
  'login.verify': 'Verify & sign in',
  'login.changeNumber': 'Change number',
  'login.resend': 'Resend OTP',
  'login.devOtp': 'Development mode — OTP: {otp}',
  'login.help': 'Not registered? Ask your Orion dealer to enrol you.',

  // Home
  'home.greeting': 'Welcome back, {name}',
  'home.kyc.verified': 'KYC verified',
  'home.kyc.pending': 'KYC pending',
  'home.kyc.rejected': 'KYC rejected',
  'home.dealer': 'Your dealer',
  'home.balance': 'Reward Points balance',
  'home.balanceHint': 'Use points in the Life Store and for Suraksha Kawach',
  'home.monthCash': 'Cash earned this month',
  'home.lifetimeCash': 'Lifetime cash earned',
  'home.cashNote': 'Cash is paid by your dealer at the counter. This is a record, not a wallet.',
  'home.litres': 'Litres this month',
  'home.toNext': '{left} L to the {next} L milestone',
  'home.allMilestones': 'All monthly milestones reached!',
  'home.scans': '{n} buckets scanned',
  'home.recent': 'Latest transactions',
  'home.seeAll': 'See all',
  'home.noTx': 'No transactions yet. Scan your first Orion bucket at your dealer.',
  'home.promoTitle': 'Redeem points for tools & gifts',
  'home.promoText': 'Roller kits, safety gear, home appliances and more in the Orion Life Store.',
  'home.promoCta': 'Open Life Store',
  'home.kawachCta': 'Protect your family with ₹5 lakh cover',

  // Wallet
  'wallet.title': 'Reward Points Wallet',
  'wallet.earned': 'Earned from scans',
  'wallet.bonus': 'Bonuses',
  'wallet.store': 'Redeemed in Life Store',
  'wallet.kawach': 'Kawach deductions',
  'wallet.statement': 'Statement',
  'wallet.filter.all': 'All',
  'wallet.filter.earned': 'Earned',
  'wallet.filter.store': 'Store',
  'wallet.filter.kawach': 'Kawach',
  'wallet.balanceAfter': 'Balance {n}',
  'wallet.empty': 'Nothing here yet.',
  'wallet.more': 'Show more',
  'tx.qr_scan': 'Bucket scan',
  'tx.life_store_redeem': 'Life Store order',
  'tx.life_store_refund': 'Life Store refund',
  'tx.kawach_renewal': 'Suraksha Kawach',
  'tx.kawach_refund': 'Kawach refund',
  'tx.admin_bonus': 'Orion bonus',
  'tx.admin_adjustment': 'Orion adjustment',

  // Activity
  'activity.title': 'Transaction timeline',
  'activity.cashPaid': 'Cash paid by dealer',
  'activity.batch': 'Batch',
  'activity.at': 'at {dealer}',

  // Store
  'store.title': 'Orion Life Store',
  'store.search': 'Search tools, gifts…',
  'store.all': 'All',
  'cat.Tools & Equipment': 'Tools & Equipment',
  'cat.Home Appliances': 'Home Appliances',
  'cat.Kitchen & Dining': 'Kitchen & Dining',
  'cat.Safety Gear': 'Safety Gear',
  'cat.Lifestyle & Electronics': 'Lifestyle & Electronics',
  'store.outOfStock': 'Out of stock',
  'store.onlyLeft': 'Only {n} left',
  'store.add': 'Add',
  'store.addToCart': 'Add to cart',
  'store.inCart': 'In cart',
  'store.specs': 'Specifications',
  'store.empty': 'No items match.',
  'store.cart': 'Cart',
  'store.viewCart': 'View cart · {n} items · {pts} Pts',
  'store.cartEmpty': 'Your cart is empty.',
  'store.total': 'Total',
  'store.yourBalance': 'Your balance',
  'store.after': 'Balance after order',
  'store.short': 'You need {n} more points',
  'store.shipTo': 'Delivery address',
  'store.recipient': 'Name',
  'store.recipientPhone': 'Mobile',
  'store.address': 'House, street, area, city',
  'store.pincode': 'PIN code',
  'store.placeOrder': 'Place order · {pts} Pts',
  'store.placing': 'Placing order…',
  'store.ordered': 'Order {no} placed! {pts} points deducted.',
  'store.myOrders': 'My orders',
  'store.noOrders': 'You have not ordered anything yet.',
  'store.unavailable': 'Some items are no longer available in that quantity. Your cart was updated.',
  'order.confirmed': 'Confirmed',
  'order.processing': 'Packing',
  'order.dispatched': 'Dispatched',
  'order.delivered': 'Delivered',
  'order.cancelled': 'Cancelled · points refunded',
  'order.tracking': '{carrier} tracking {no}',

  // Kawach
  'kawach.title': 'Orion Suraksha Kawach',
  'kawach.tagline': 'Personal accident cover for you and your family',
  'kawach.coverage': 'Coverage',
  'kawach.member': 'Card member ID',
  'kawach.policy': 'Policy number',
  'kawach.nominee': 'Nominee',
  'kawach.start': 'Cover from',
  'kawach.renewal': 'Renewal date',
  'kawach.helpline': 'Claim helpline',
  'kawach.download': 'Download policy PDF',
  'kawach.autoRenew': 'Auto-renew with points',
  'kawach.autoRenewHint': '{cost} points are deducted automatically when renewal is due.',
  'kawach.state.active': 'Protected',
  'kawach.state.renewal_due': 'Renewal due in {days} days',
  'kawach.state.warning': 'Renewal due in {days} days — not enough points',
  'kawach.state.expired': 'Cover expired',
  'kawach.state.not_enrolled': 'Not protected yet',
  'kawach.tracker.title': 'Your application is being processed',
  'kawach.tracker.applied': 'Applied · points paid',
  'kawach.tracker.forwarded': 'Forwarded to Insurer Desk',
  'kawach.tracker.issued': 'Card issued',
  'kawach.tracker.note': 'Card issuance in progress. You will see your card here as soon as it is issued.',
  'kawach.cost': '{cost} points per year',
  'kawach.enroll': 'Enrol for {cost} points',
  'kawach.renew': 'Renew for {cost} points',
  'kawach.shortTitle': 'You need {n} more points',
  'kawach.shortBuckets': 'About {n} more 20 L buckets of Orion paint',
  'kawach.progress': '{have} of {cost} points',
  'kawach.nomineeTitle': 'Nominee details',
  'kawach.nomineeName': 'Nominee name',
  'kawach.nomineeRelation': 'Relation (wife, son, mother…)',
  'kawach.nomineePhone': 'Nominee mobile',
  'kawach.confirm': 'Pay {cost} points & apply',
  'kawach.applied': 'Application sent! {cost} points deducted.',
  'kawach.blocked.kyc_not_verified': 'Your KYC must be verified first. Please contact your dealer.',
  'kawach.blocked.painter_on_hold': 'Your account is on hold. Please contact your dealer.',
  'kawach.blocked.already_covered': 'Renewal opens 30 days before your cover ends.',
  'kawach.cancelled': 'Your last application was cancelled by Orion HQ and the points were refunded. Reason: {reason}',
  'kawach.daysLeft': '{days} days left',
} as const satisfies Record<string, string>;

export type Key = keyof typeof DICT;
type Vars = Record<string, string | number>;

function fill(s: string, vars?: Vars) {
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

/** English-only for now; keeping strings in one place makes adding a language later a single-file change. */
export function useT() {
  return (key: Key, vars?: Vars) => fill(DICT[key], vars);
}

/** For keys built from data (categories, statuses): falls back to the raw value when there is no entry. */
export function useTx() {
  return (key: string, fallback: string, vars?: Vars) => (key in DICT ? fill(DICT[key as Key], vars) : fallback);
}

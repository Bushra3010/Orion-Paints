'use client';

import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Lang = 'en' | 'hi';

/**
 * Every visible string in the painter app, in English and Hindi. `{name}` style placeholders are filled by t().
 * Product names, dealer names and other data from HQ are shown as entered.
 */
const DICT = {
  // Shell
  'nav.home': ['Home', 'होम'],
  'nav.wallet': ['Wallet', 'वॉलेट'],
  'nav.store': ['Life Store', 'लाइफ़ स्टोर'],
  'nav.kawach': ['Kawach', 'कवच'],
  'nav.activity': ['Activity', 'गतिविधि'],
  'common.loading': ['Loading…', 'लोड हो रहा है…'],
  'common.retry': ['Try again', 'फिर से कोशिश करें'],
  'common.pts': ['Pts', 'पॉइंट्स'],
  'common.points': ['points', 'पॉइंट्स'],
  'common.signOut': ['Sign out', 'साइन आउट'],
  'common.close': ['Close', 'बंद करें'],
  'common.back': ['Back', 'वापस'],
  'common.cancel': ['Cancel', 'रद्द करें'],
  'common.offline': ['Cannot reach Orion right now. Check your internet and try again.', 'अभी Orion से संपर्क नहीं हो पा रहा। इंटरनेट जाँचें और फिर कोशिश करें।'],

  // Login
  'login.title': ['Welcome to Orion Paints', 'Orion Paints में आपका स्वागत है'],
  'login.subtitle': ['Sign in with your registered mobile number', 'अपने रजिस्टर्ड मोबाइल नंबर से साइन इन करें'],
  'login.phone': ['Mobile number', 'मोबाइल नंबर'],
  'login.sendOtp': ['Send OTP', 'OTP भेजें'],
  'login.otp': ['Enter the 6-digit OTP', '6 अंकों का OTP डालें'],
  'login.otpSent': ['OTP sent to {phone}', '{phone} पर OTP भेजा गया'],
  'login.verify': ['Verify & sign in', 'जाँचें और साइन इन करें'],
  'login.changeNumber': ['Change number', 'नंबर बदलें'],
  'login.resend': ['Resend OTP', 'OTP दोबारा भेजें'],
  'login.devOtp': ['Development mode — OTP: {otp}', 'डेवलपमेंट मोड — OTP: {otp}'],
  'login.help': ['Not registered? Ask your Orion dealer to enrol you.', 'रजिस्टर नहीं हैं? अपने Orion डीलर से जुड़ने के लिए कहें।'],

  // Home
  'home.greeting': ['Namaste, {name}', 'नमस्ते, {name}'],
  'home.kyc.verified': ['KYC verified', 'KYC सत्यापित'],
  'home.kyc.pending': ['KYC pending', 'KYC बाकी है'],
  'home.kyc.rejected': ['KYC rejected', 'KYC अस्वीकृत'],
  'home.dealer': ['Your dealer', 'आपके डीलर'],
  'home.balance': ['Reward Points balance', 'रिवॉर्ड पॉइंट्स बैलेंस'],
  'home.balanceHint': ['Use points in the Life Store and for Suraksha Kawach', 'पॉइंट्स लाइफ़ स्टोर और सुरक्षा कवच के लिए इस्तेमाल करें'],
  'home.monthCash': ['Cash earned this month', 'इस महीने की नकद कमाई'],
  'home.lifetimeCash': ['Lifetime cash earned', 'कुल नकद कमाई'],
  'home.cashNote': ['Cash is paid by your dealer at the counter. This is a record, not a wallet.', 'नकद राशि डीलर काउंटर पर देते हैं। यह केवल रिकॉर्ड है, वॉलेट नहीं।'],
  'home.litres': ['Litres this month', 'इस महीने के लीटर'],
  'home.toNext': ['{left} L to the {next} L milestone', '{next} L लक्ष्य तक {left} L बाकी'],
  'home.allMilestones': ['All monthly milestones reached!', 'इस महीने के सभी लक्ष्य पूरे!'],
  'home.scans': ['{n} buckets scanned', '{n} बाल्टी स्कैन हुईं'],
  'home.recent': ['Latest transactions', 'हाल के लेन-देन'],
  'home.seeAll': ['See all', 'सभी देखें'],
  'home.noTx': ['No transactions yet. Scan your first Orion bucket at your dealer.', 'अभी कोई लेन-देन नहीं। डीलर के यहाँ अपनी पहली Orion बाल्टी स्कैन कराएँ।'],
  'home.promoTitle': ['Redeem points for tools & gifts', 'पॉइंट्स से औज़ार और उपहार लें'],
  'home.promoText': ['Roller kits, safety gear, home appliances and more in the Orion Life Store.', 'Orion लाइफ़ स्टोर में रोलर किट, सुरक्षा उपकरण, घरेलू सामान और बहुत कुछ।'],
  'home.promoCta': ['Open Life Store', 'लाइफ़ स्टोर खोलें'],
  'home.kawachCta': ['Protect your family with ₹5 lakh cover', '₹5 लाख कवर से अपने परिवार को सुरक्षित करें'],

  // Wallet
  'wallet.title': ['Reward Points Wallet', 'रिवॉर्ड पॉइंट्स वॉलेट'],
  'wallet.earned': ['Earned from scans', 'स्कैन से कमाए'],
  'wallet.bonus': ['Bonuses', 'बोनस'],
  'wallet.store': ['Redeemed in Life Store', 'लाइफ़ स्टोर में खर्च'],
  'wallet.kawach': ['Kawach deductions', 'कवच कटौती'],
  'wallet.statement': ['Statement', 'स्टेटमेंट'],
  'wallet.filter.all': ['All', 'सभी'],
  'wallet.filter.earned': ['Earned', 'कमाए'],
  'wallet.filter.store': ['Store', 'स्टोर'],
  'wallet.filter.kawach': ['Kawach', 'कवच'],
  'wallet.balanceAfter': ['Balance {n}', 'बैलेंस {n}'],
  'wallet.empty': ['Nothing here yet.', 'अभी यहाँ कुछ नहीं है।'],
  'wallet.more': ['Show more', 'और दिखाएँ'],
  'tx.qr_scan': ['Bucket scan', 'बाल्टी स्कैन'],
  'tx.life_store_redeem': ['Life Store order', 'लाइफ़ स्टोर ऑर्डर'],
  'tx.life_store_refund': ['Life Store refund', 'लाइफ़ स्टोर रिफ़ंड'],
  'tx.kawach_renewal': ['Suraksha Kawach', 'सुरक्षा कवच'],
  'tx.kawach_refund': ['Kawach refund', 'कवच रिफ़ंड'],
  'tx.admin_bonus': ['Orion bonus', 'Orion बोनस'],
  'tx.admin_adjustment': ['Orion adjustment', 'Orion समायोजन'],

  // Activity
  'activity.title': ['Transaction timeline', 'लेन-देन टाइमलाइन'],
  'activity.cashPaid': ['Cash paid by dealer', 'डीलर द्वारा दिया नकद'],
  'activity.batch': ['Batch', 'बैच'],
  'activity.at': ['at {dealer}', '{dealer} पर'],

  // Store
  'store.title': ['Orion Life Store', 'Orion लाइफ़ स्टोर'],
  'store.search': ['Search tools, gifts…', 'औज़ार, उपहार खोजें…'],
  'store.all': ['All', 'सभी'],
  'cat.Tools & Equipment': ['Tools & Equipment', 'औज़ार और उपकरण'],
  'cat.Home Appliances': ['Home Appliances', 'घरेलू उपकरण'],
  'cat.Kitchen & Dining': ['Kitchen & Dining', 'रसोई और डाइनिंग'],
  'cat.Safety Gear': ['Safety Gear', 'सुरक्षा उपकरण'],
  'cat.Lifestyle & Electronics': ['Lifestyle & Electronics', 'लाइफ़स्टाइल और इलेक्ट्रॉनिक्स'],
  'store.outOfStock': ['Out of stock', 'स्टॉक में नहीं'],
  'store.onlyLeft': ['Only {n} left', 'सिर्फ़ {n} बचे'],
  'store.add': ['Add', 'जोड़ें'],
  'store.addToCart': ['Add to cart', 'कार्ट में जोड़ें'],
  'store.inCart': ['In cart', 'कार्ट में है'],
  'store.specs': ['Specifications', 'विवरण'],
  'store.empty': ['No items match.', 'कोई आइटम नहीं मिला।'],
  'store.cart': ['Cart', 'कार्ट'],
  'store.viewCart': ['View cart · {n} items · {pts} Pts', 'कार्ट देखें · {n} आइटम · {pts} पॉइंट्स'],
  'store.cartEmpty': ['Your cart is empty.', 'आपका कार्ट खाली है।'],
  'store.total': ['Total', 'कुल'],
  'store.yourBalance': ['Your balance', 'आपका बैलेंस'],
  'store.after': ['Balance after order', 'ऑर्डर के बाद बैलेंस'],
  'store.short': ['You need {n} more points', 'आपको {n} और पॉइंट्स चाहिए'],
  'store.shipTo': ['Delivery address', 'डिलीवरी पता'],
  'store.recipient': ['Name', 'नाम'],
  'store.recipientPhone': ['Mobile', 'मोबाइल'],
  'store.address': ['House, street, area, city', 'मकान, गली, इलाका, शहर'],
  'store.pincode': ['PIN code', 'पिन कोड'],
  'store.placeOrder': ['Place order · {pts} Pts', 'ऑर्डर करें · {pts} पॉइंट्स'],
  'store.placing': ['Placing order…', 'ऑर्डर हो रहा है…'],
  'store.ordered': ['Order {no} placed! {pts} points deducted.', 'ऑर्डर {no} हो गया! {pts} पॉइंट्स कटे।'],
  'store.myOrders': ['My orders', 'मेरे ऑर्डर'],
  'store.noOrders': ['You have not ordered anything yet.', 'आपने अभी तक कुछ ऑर्डर नहीं किया।'],
  'store.unavailable': ['Some items are no longer available in that quantity. Your cart was updated.', 'कुछ आइटम उतनी मात्रा में उपलब्ध नहीं हैं। कार्ट अपडेट कर दिया गया है।'],
  'order.confirmed': ['Confirmed', 'कन्फ़र्म'],
  'order.processing': ['Packing', 'पैक हो रहा है'],
  'order.dispatched': ['Dispatched', 'भेज दिया'],
  'order.delivered': ['Delivered', 'डिलीवर हो गया'],
  'order.cancelled': ['Cancelled · points refunded', 'रद्द · पॉइंट्स वापस'],
  'order.tracking': ['{carrier} tracking {no}', '{carrier} ट्रैकिंग {no}'],

  // Kawach
  'kawach.title': ['Orion Suraksha Kawach', 'Orion सुरक्षा कवच'],
  'kawach.tagline': ['Personal accident cover for you and your family', 'आपके और आपके परिवार के लिए दुर्घटना बीमा कवर'],
  'kawach.coverage': ['Coverage', 'कवरेज'],
  'kawach.member': ['Card member ID', 'कार्ड मेंबर ID'],
  'kawach.policy': ['Policy number', 'पॉलिसी नंबर'],
  'kawach.nominee': ['Nominee', 'नॉमिनी'],
  'kawach.start': ['Cover from', 'कवर शुरू'],
  'kawach.renewal': ['Renewal date', 'नवीनीकरण तिथि'],
  'kawach.helpline': ['Claim helpline', 'क्लेम हेल्पलाइन'],
  'kawach.download': ['Download policy PDF', 'पॉलिसी PDF डाउनलोड करें'],
  'kawach.autoRenew': ['Auto-renew with points', 'पॉइंट्स से ऑटो-रिन्यू'],
  'kawach.autoRenewHint': ['{cost} points are deducted automatically when renewal is due.', 'नवीनीकरण के समय {cost} पॉइंट्स अपने आप कटेंगे।'],
  'kawach.state.active': ['Protected', 'सुरक्षित'],
  'kawach.state.renewal_due': ['Renewal due in {days} days', '{days} दिन में नवीनीकरण'],
  'kawach.state.warning': ['Renewal due in {days} days — not enough points', '{days} दिन में नवीनीकरण — पॉइंट्स कम हैं'],
  'kawach.state.expired': ['Cover expired', 'कवर समाप्त'],
  'kawach.state.not_enrolled': ['Not protected yet', 'अभी सुरक्षित नहीं'],
  'kawach.tracker.title': ['Your application is being processed', 'आपका आवेदन प्रक्रिया में है'],
  'kawach.tracker.applied': ['Applied · points paid', 'आवेदन · पॉइंट्स भुगतान'],
  'kawach.tracker.forwarded': ['Forwarded to Insurer Desk', 'बीमा डेस्क को भेजा गया'],
  'kawach.tracker.issued': ['Card issued', 'कार्ड जारी'],
  'kawach.tracker.note': ['Card issuance in progress. You will see your card here as soon as it is issued.', 'कार्ड जारी हो रहा है। जारी होते ही आपका कार्ड यहाँ दिखेगा।'],
  'kawach.cost': ['{cost} points per year', '{cost} पॉइंट्स प्रति वर्ष'],
  'kawach.enroll': ['Enrol for {cost} points', '{cost} पॉइंट्स में जुड़ें'],
  'kawach.renew': ['Renew for {cost} points', '{cost} पॉइंट्स में रिन्यू करें'],
  'kawach.shortTitle': ['You need {n} more points', 'आपको {n} और पॉइंट्स चाहिए'],
  'kawach.shortBuckets': ['About {n} more 20 L buckets of Orion paint', 'Orion पेंट की लगभग {n} और 20 L बाल्टियाँ'],
  'kawach.progress': ['{have} of {cost} points', '{cost} में से {have} पॉइंट्स'],
  'kawach.nomineeTitle': ['Nominee details', 'नॉमिनी की जानकारी'],
  'kawach.nomineeName': ['Nominee name', 'नॉमिनी का नाम'],
  'kawach.nomineeRelation': ['Relation (wife, son, mother…)', 'रिश्ता (पत्नी, बेटा, माँ…)'],
  'kawach.nomineePhone': ['Nominee mobile', 'नॉमिनी का मोबाइल'],
  'kawach.confirm': ['Pay {cost} points & apply', '{cost} पॉइंट्स देकर आवेदन करें'],
  'kawach.applied': ['Application sent! {cost} points deducted.', 'आवेदन भेज दिया! {cost} पॉइंट्स कटे।'],
  'kawach.blocked.kyc_not_verified': ['Your KYC must be verified first. Please contact your dealer.', 'पहले आपका KYC सत्यापित होना ज़रूरी है। अपने डीलर से संपर्क करें।'],
  'kawach.blocked.painter_on_hold': ['Your account is on hold. Please contact your dealer.', 'आपका खाता होल्ड पर है। अपने डीलर से संपर्क करें।'],
  'kawach.blocked.already_covered': ['Renewal opens 30 days before your cover ends.', 'कवर समाप्त होने से 30 दिन पहले नवीनीकरण खुलेगा।'],
  'kawach.cancelled': ['Your last application was cancelled by Orion HQ and the points were refunded. Reason: {reason}', 'आपका पिछला आवेदन Orion HQ ने रद्द किया और पॉइंट्स वापस कर दिए। कारण: {reason}'],
  'kawach.daysLeft': ['{days} days left', '{days} दिन बाकी'],
} as const satisfies Record<string, readonly [string, string]>;

export type Key = keyof typeof DICT;
type Vars = Record<string, string | number>;

const LangCtx = createContext<{ lang: Lang; setLang: (l: Lang) => void } | null>(null);
const STORAGE_KEY = 'orion_lang';

function readStored(): Lang | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === 'en' || v === 'hi' ? v : null;
  } catch {
    return null;
  }
}

/** Hindi by default (the PRD's default painter language); the switch is remembered on the device. */
export function I18nProvider({ children }: { children: ReactNode }) {
  // Server HTML and the first client render are Hindi; a saved English choice applies right after mount
  // (reading storage during render would make the two disagree).
  const [lang, setLangState] = useState<Lang>('hi');
  useEffect(() => {
    const stored = readStored();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stored) setLangState(stored);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      /* private mode: the choice lasts for this visit */
    }
  }, []);
  const value = useMemo(() => ({ lang, setLang }), [lang, setLang]);
  return <LangCtx value={value}>{children}</LangCtx>;
}

export function useLang() {
  const v = use(LangCtx);
  if (!v) throw new Error('useLang outside I18nProvider');
  return v;
}

export function useT() {
  const { lang } = useLang();
  return useCallback(
    (key: Key, vars?: Vars) => {
      let s: string = DICT[key][lang === 'hi' ? 1 : 0];
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
      return s;
    },
    [lang],
  );
}

/** For keys built from data (categories, statuses): falls back to the raw value when there is no translation. */
export function useTx() {
  const t = useT();
  return (key: string, fallback: string, vars?: Vars) => (key in DICT ? t(key as Key, vars) : fallback);
}

// Indian states and union territories, spelled the way invoices compare them (CGST + SGST when the
// customer's state is the shop's, IGST otherwise). Used by the checkout <select> and by the server,
// which turns common short forms and old names ("GJ", "Gujrat", "Orissa") into the listed name.
// Plain ESM with no Node imports: the checkout page imports it too.
export const STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
  'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana',
  'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  // Union territories
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi',
  'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry',
];

const key = v => String(v ?? '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z]+/g, ' ').trim();
const BY_KEY = new Map(STATES.map(s => [key(s), s]));
// Short codes (vehicle / ISO 3166-2:IN), old names and everyday misspellings.
const ALIAS = {
  ap: 'Andhra Pradesh', ar: 'Arunachal Pradesh', as: 'Assam', br: 'Bihar', cg: 'Chhattisgarh', ct: 'Chhattisgarh',
  ga: 'Goa', gj: 'Gujarat', hr: 'Haryana', hp: 'Himachal Pradesh', jh: 'Jharkhand', ka: 'Karnataka', kl: 'Kerala',
  mp: 'Madhya Pradesh', mh: 'Maharashtra', mn: 'Manipur', ml: 'Meghalaya', mz: 'Mizoram', nl: 'Nagaland',
  od: 'Odisha', or: 'Odisha', pb: 'Punjab', rj: 'Rajasthan', sk: 'Sikkim', tn: 'Tamil Nadu', ts: 'Telangana',
  tg: 'Telangana', tr: 'Tripura', up: 'Uttar Pradesh', uk: 'Uttarakhand', ut: 'Uttarakhand', wb: 'West Bengal',
  an: 'Andaman and Nicobar Islands', ch: 'Chandigarh', dn: 'Dadra and Nagar Haveli and Daman and Diu',
  dd: 'Dadra and Nagar Haveli and Daman and Diu', dh: 'Dadra and Nagar Haveli and Daman and Diu', dl: 'Delhi',
  jk: 'Jammu and Kashmir', la: 'Ladakh', ld: 'Lakshadweep', py: 'Puducherry',
  gujrat: 'Gujarat', orissa: 'Odisha', pondicherry: 'Puducherry', uttaranchal: 'Uttarakhand', chattisgarh: 'Chhattisgarh',
  chhatisgarh: 'Chhattisgarh', telengana: 'Telangana', tamilnadu: 'Tamil Nadu', 'new delhi': 'Delhi', 'nct of delhi': 'Delhi',
  'delhi ncr': 'Delhi', 'andaman and nicobar': 'Andaman and Nicobar Islands', 'andaman nicobar islands': 'Andaman and Nicobar Islands',
  'dadra and nagar haveli': 'Dadra and Nagar Haveli and Daman and Diu', 'daman and diu': 'Dadra and Nagar Haveli and Daman and Diu',
  'jammu kashmir': 'Jammu and Kashmir', 'j and k': 'Jammu and Kashmir',
};

// The listed name for what was typed, picked or autofilled; '' if it isn't recognisably one of them.
export function normState(v) {
  const k = key(v);
  return BY_KEY.get(k) || ALIAS[k] || ALIAS[k.replace(/ /g, '')] || '';
}

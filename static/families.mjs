// Protocol families (spec §6.1): ids, labels and colours, and the protocol -> family
// table. FAMILY_BY_PROTOCOL mirrors FAMILY_BY_PROTOCOL in tpot_catalog.py; the fixture
// tests/fixtures/family_by_protocol.json keeps both equal (tests/js/families.test.mjs,
// tests/test_catalog.py). Map colours come only from here, never from a message field.

export const FAMILY_IDS = Object.freeze(['shell', 'web', 'files', 'desktop', 'data', 'ics', 'other']);

export const FAMILIES = Object.freeze([
  { id: 'shell', label: 'Remote shell', color: '#E20074' },
  { id: 'web', label: 'Web', color: '#5B9CC4' },
  { id: 'files', label: 'Files & directory', color: '#ECEFF9' },
  { id: 'desktop', label: 'Remote desktop', color: '#E89BC2' },
  { id: 'data', label: 'Databases', color: '#F4B400' },
  { id: 'ics', label: 'ICS, IoT & medical', color: '#3FA34D' },
  { id: 'other', label: 'Other', color: '#7A7A85' },
].map((f) => Object.freeze(f)));

export const FAMILY_BY_PROTOCOL = Object.freeze(Object.assign(Object.create(null), {
  'ADB': 'shell', 'SSH': 'shell', 'TELNET': 'shell',
  'HTTP': 'web', 'HTTPS': 'web',
  'FTP': 'files', 'FTP-DATA': 'files', 'LDAP': 'files', 'NFS': 'files', 'RPC': 'files',
  'SMB': 'files', 'TFTP': 'files', 'WINS': 'files',
  'RDP': 'desktop', 'VNC': 'desktop',
  'ELASTICSEARCH': 'data', 'MEMCACHED': 'data', 'MONGODB': 'data', 'MYSQL': 'data',
  'ORACLE': 'data', 'POSTGRESQL': 'data', 'REDIS': 'data', 'SQL': 'data',
  'DICOM': 'ics', 'HL7': 'ics', 'IEC104': 'ics', 'INDUSTRIAL': 'ics', 'IPMI': 'ics', 'IPP': 'ics',
  'JETDIRECT': 'ics', 'MODBUS': 'ics', 'MQTT': 'ics', 'SCADA': 'ics',
  'CHARGEN': 'other', 'DHCP': 'other', 'DNS': 'other', 'EMAIL': 'other', 'IMAP': 'other',
  'IMAPS': 'other', 'IPSEC': 'other', 'IRC': 'other', 'NTP': 'other', 'OTHER': 'other',
  'POP3': 'other', 'POP3S': 'other', 'PPTP': 'other', 'SIP': 'other', 'SMTP': 'other',
  'SMTPS': 'other', 'SNMP': 'other', 'SOCKS': 'other', 'SSDP': 'other',
}));

const BY_ID = Object.freeze(Object.assign(Object.create(null),
  Object.fromEntries(FAMILIES.map((f) => [f.id, f]))));
const OTHER = BY_ID.other;
const own = (table, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);

export function isFamily(id) {
  return own(BY_ID, id);
}

export function familyOf(event) {
  if (event == null) return 'other';
  if (isFamily(event.family)) return event.family;
  const protocol = typeof event.protocol === 'string' ? event.protocol.toUpperCase() : '';
  return own(FAMILY_BY_PROTOCOL, protocol) ? FAMILY_BY_PROTOCOL[protocol] : 'other';
}

export function familyColor(id) {
  return (isFamily(id) ? BY_ID[id] : OTHER).color;
}

export function familyLabel(id) {
  return (isFamily(id) ? BY_ID[id] : OTHER).label;
}

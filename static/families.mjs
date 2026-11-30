// Protocol families (spec §6.1): ids, labels and colours, and the protocol -> family
// table. FAMILY_BY_PROTOCOL mirrors FAMILY_BY_PROTOCOL in tpot_catalog.py; the fixture
// tests/fixtures/family_by_protocol.json keeps both equal (tests/js/families.test.mjs,
// tests/test_catalog.py). Map colours come only from here, never from a message field.

export const FAMILY_IDS = Object.freeze([
  'shell', 'web', 'files', 'desktop', 'data', 'ics', 'mail', 'network', 'vpn', 'voice', 'cloud', 'other',
]);

export const FAMILIES = Object.freeze([
  { id: 'shell', label: 'Remote shell', color: '#E20074' },
  { id: 'web', label: 'Web', color: '#5B9CC4' },
  { id: 'files', label: 'Files & directory', color: '#ECEFF9' },
  { id: 'desktop', label: 'Remote desktop', color: '#E89BC2' },
  { id: 'data', label: 'Databases', color: '#F4B400' },
  { id: 'ics', label: 'ICS, IoT & medical', color: '#3FA34D' },
  { id: 'mail', label: 'Mail', color: '#A77CFF' },
  { id: 'network', label: 'Network services', color: '#35C8BC' },
  { id: 'vpn', label: 'VPN & Proxy', color: '#FF805A' },
  { id: 'voice', label: 'Voice & Messaging', color: '#65B7F0' },
  { id: 'cloud', label: 'Containers & Cloud', color: '#D8BD55' },
  { id: 'other', label: 'Other', color: '#7A7A85' },
].map((f) => Object.freeze(f)));

export const FAMILY_BY_PROTOCOL = Object.freeze(Object.assign(Object.create(null), {
  'ADB': 'shell', 'SSH': 'shell', 'TELNET': 'shell',
  'HTTP': 'web', 'HTTPS': 'web',
  'FTP': 'files', 'FTP-DATA': 'files', 'LDAP': 'files', 'NFS': 'files', 'RPC': 'files',
  'SMB': 'files', 'TFTP': 'files',
  'RDP': 'desktop', 'VNC': 'desktop',
  'ELASTICSEARCH': 'data', 'MEMCACHED': 'data', 'MONGODB': 'data', 'MYSQL': 'data',
  'ORACLE': 'data', 'POSTGRESQL': 'data', 'REDIS': 'data', 'SQL': 'data',
  'DICOM': 'ics', 'HL7': 'ics', 'IEC104': 'ics', 'INDUSTRIAL': 'ics', 'IPMI': 'ics', 'IPP': 'ics',
  'JETDIRECT': 'ics', 'MODBUS': 'ics', 'MQTT': 'ics', 'SCADA': 'ics',
  'EMAIL': 'mail', 'IMAP': 'mail', 'IMAPS': 'mail', 'POP3': 'mail', 'POP3S': 'mail', 'SMTP': 'mail',
  'SMTPS': 'mail',
  'CHARGEN': 'network', 'DHCP': 'network', 'DNS': 'network', 'NTP': 'network', 'SNMP': 'network',
  'SSDP': 'network', 'WINS': 'network',
  'IPSEC': 'vpn', 'PPTP': 'vpn', 'SOCKS': 'vpn',
  'IRC': 'voice', 'SIP': 'voice', 'XMPP': 'voice',
  'DOCKER': 'cloud', 'KUBERNETES': 'cloud', 'OTHER': 'other',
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

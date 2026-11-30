"""Shared T-Pot catalog: honeypot types, port map and protocol families.

Standard library only. Used by DataServer.py, pulse.py and the demo modules.
"""

# The landing page's list (tpotce dev-24.04.2 docker/nginx/dist/html/assets/queries.json).
HONEYPOT_TYPES = (
    "Adbhoney", "Beelzebub", "Ciscoasa", "CitrixHoneypot", "ConPot", "Cowrie", "Ddospot",
    "Dicompot", "Dionaea", "ElasticPot", "Endlessh", "Galah", "Glutton", "Go-pot", "H0neytr4p",
    "Hellpot", "Heralding", "Honeyaml", "Honeypots", "Honeytrap", "Ipphoney", "Log4pot",
    "Mailoney", "Medpot", "Miniprint", "RDPHoneypot", "Redishoneypot", "Sentrypeer", "Wordpot",
)

PORT_MAP = {
    19: "CHARGEN",
    20: "FTP-DATA",
    21: "FTP",
    22: "SSH",
    2222: "SSH",
    23: "TELNET",
    2223: "TELNET",
    25: "SMTP",
    42: "WINS",
    53: "DNS",
    67: "DHCP",
    69: "TFTP",
    80: "HTTP",
    81: "HTTP",
    104: "DICOM",
    110: "POP3",
    123: "NTP",
    135: "RPC",
    143: "IMAP",
    161: "SNMP",
    389: "LDAP",
    443: "HTTPS",
    445: "SMB",
    465: "SMTPS",
    502: "MODBUS",
    587: "EMAIL",
    623: "IPMI",
    631: "IPP",
    993: "IMAPS",
    995: "POP3S",
    1025: "NFS",
    1080: "SOCKS",
    1433: "SQL",
    1521: "ORACLE",
    1723: "PPTP",
    1883: "MQTT",
    1900: "SSDP",
    2375: "DOCKER",
    2376: "DOCKER",
    2404: "IEC104",
    2575: "HL7",
    3306: "MYSQL",
    3389: "RDP",
    5000: "IPSEC",
    5060: "SIP",
    5061: "SIP",
    5222: "XMPP",
    5269: "XMPP",
    5432: "POSTGRESQL",
    5555: "ADB",
    5900: "VNC",
    6443: "KUBERNETES",
    6379: "REDIS",
    6667: "IRC",
    8080: "HTTP",
    8888: "HTTP",
    8443: "HTTPS",
    9100: "JETDIRECT",
    9200: "ELASTICSEARCH",
    10001: "INDUSTRIAL",
    11112: "DICOM",
    11211: "MEMCACHED",
    27017: "MONGODB",
    50100: "SCADA",
}

FAMILIES = ("shell", "web", "files", "desktop", "data", "ics", "mail", "network", "vpn", "voice",
            "cloud", "other")

_FAMILY_PROTOCOLS = {
    "shell": ("SSH", "TELNET", "ADB"),
    "web": ("HTTP", "HTTPS"),
    "files": ("SMB", "FTP", "FTP-DATA", "TFTP", "NFS", "LDAP", "RPC"),
    "desktop": ("RDP", "VNC"),
    "data": ("MYSQL", "SQL", "POSTGRESQL", "REDIS", "MONGODB", "ELASTICSEARCH", "MEMCACHED",
             "ORACLE"),
    "ics": ("IEC104", "SCADA", "INDUSTRIAL", "MODBUS", "MQTT", "DICOM", "HL7", "IPMI", "IPP",
            "JETDIRECT"),
    "mail": ("SMTP", "SMTPS", "EMAIL", "POP3", "POP3S", "IMAP", "IMAPS"),
    "network": ("DNS", "NTP", "SNMP", "DHCP", "SSDP", "CHARGEN", "WINS"),
    "vpn": ("PPTP", "IPSEC", "SOCKS"),
    "voice": ("SIP", "IRC", "XMPP"),
    "cloud": ("DOCKER", "KUBERNETES"),
    "other": ("OTHER",),
}

FAMILY_BY_PROTOCOL = {proto: family for family, protos in _FAMILY_PROTOCOLS.items()
                      for proto in protos}


def port_to_type(port):
    try:
        return PORT_MAP.get(int(port), "OTHER")
    except Exception:
        return "OTHER"


def family_of(protocol):
    if not isinstance(protocol, str):
        return "other"
    return FAMILY_BY_PROTOCOL.get(protocol.upper(), "other")

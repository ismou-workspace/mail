/** What the server's and the domains' checks say, by key (`{name}` is what a result names). */
const en = {
  text: '{text}',
  'dns-silent': 'The DNS did not answer ({reason}).',
  'no-hostname': 'Set the mail server’s host name first.',
  'mx-missing': 'No MX record names {host}.',
  'mx-others':
    'Other servers receive this domain too: mail they take never reaches the mailboxes here.',
  'spf-missing': 'No SPF record.',
  'spf-several': 'Several SPF records: merge them into one.',
  'spf-open': 'The record lets any server send for the domain.',
  'spf-relay':
    'Mail leaves through the relay: make sure the record allows it (its SPF include, if it gives one, rather than a:).',
  'spf-no-address': 'The server’s host name has no address to check.',
  'spf-refuses': 'It does not allow {addresses}.',
  'dkim-missing': 'No DKIM key published.',
  'dkim-next': 'Publish it: the new key signs once it is found.',
  'dkim-other': 'The key published is not the one to publish.',
  'dmarc-missing': 'No DMARC policy.',
  'dmarc-several': 'Several DMARC records: keep one.',
  'dmarc-no-policy': 'The record gives no policy (p=).',
  'dmarc-watches':
    'p=none only watches: quarantine or reject keeps others from sending as the domain.',
  'dmarc-watches-inherited':
    'Inherited from {domain}. p=none only watches: quarantine or reject keeps others from sending as the domain.',
  'dmarc-inherited': 'Inherited from {domain}.',
  'reverse-relay': 'Mail leaves through the relay: its reverse DNS is its own.',
  'reverse-no-address': 'The server’s host name has no address: its reverse DNS can’t be checked.',
  'reverse-other':
    'It names another host: ask whoever gives {address} (the host) to set it to {host}.',
  'reverse-set': 'Ask whoever gives {address} (the host) to set its reverse DNS to {host}.',
  listed: 'Listed addresses see their mail refused: ask each list to remove them.',
  'mta-sts-optional':
    'Optional: senders then always encrypt. It also needs https://mta-sts.{domain}/.well-known/mta-sts.txt (“version: STSv1”, “mode: enforce”, “mx: {host}”, “max_age: 604800”).',
  'mta-sts-unread':
    'Its policy file can’t be read at https://mta-sts.{domain}/.well-known/mta-sts.txt.',
  'mta-sts-mode': 'Mode {mode}.',
  'mta-sts-mx': 'The policy’s mx lines don’t name {host}.',
  'tls-rpt-optional': 'Optional: senders then report their failures to encrypt.',
  'local-address':
    'The app’s address is a local one: give the server a name pointing at it, such as mail.example.com.',
  proxied:
    '{host} goes through {proxy}’s proxy, which carries no mail: add a DNS-only record (mail.example.com) pointing at this server, and give the server that name.',
  'no-a-record': '{host} has no A record: point it at this server.',
  resolves: '{host} is {addresses}.',
  'ipv6-only': '{host} has an IPv6 address only: many servers send over IPv4.',
  'through-relay': 'Mail leaves through the relay.',
  'resolve-first': 'The host name must resolve first.',
  'reverse-failing':
    'Ask your host to set the reverse DNS of {addresses} to {host}: Gmail refuses mail without it.',
  'reverse-another': 'It resolves back, but names another host than {host}.',
  'reverse-names': 'It names {host}.',
  'no-relay': 'No relay is set.',
  'relay-ok': '{host} takes the login.',
  'port-open': 'Port 25 out is open.',
  'port-closed':
    'Port 25 out is closed (many hosts block it): ask your host to open it, or send through a relay.',
  direct: 'Mail goes straight to each server.',
  'nothing-to-check': 'Nothing to check.',
  unlisted: 'On no blocklist.',
  'server-listed': 'Listed: {entries}. Ask each list to remove it.',
  'not-listening': 'The server does not listen.',
  listening:
    'Listening: port 25 of the host must lead to port {port}, where the server listens (Docker: ports “25:{port}” on the container running it).',
  'port-25-silent':
    'Nothing answers on port 25 of {host} ({address}): port 25 of the host must lead to port {port}, where the server listens (Docker: ports “25:{port}” on the container running it), and the firewall must let it in. Some home connections block it.',
  'port-25-other':
    'Another server answers on port 25 of {host} ({address}): “{greeting}”. Stop it, or lead port 25 to port {port}.',
  'port-25-ours': 'Port 25 of {host} reaches the server: mail comes in.',
};

const fr: Record<keyof typeof en, string> = {
  text: '{text}',
  'dns-silent': 'Le DNS n’a pas répondu ({reason}).',
  'no-hostname': 'Donnez d’abord un nom au serveur de mail.',
  'mx-missing': 'Aucun enregistrement MX ne nomme {host}.',
  'mx-others':
    'D’autres serveurs reçoivent aussi ce domaine : les mails qu’ils prennent n’arrivent jamais ici.',
  'spf-missing': 'Aucun enregistrement SPF.',
  'spf-several': 'Plusieurs enregistrements SPF : réunissez-les en un seul.',
  'spf-open': 'L’enregistrement laisse n’importe quel serveur envoyer pour le domaine.',
  'spf-relay':
    'Les mails partent par le relais : vérifiez que l’enregistrement l’autorise (son « include » SPF, s’il en donne un, plutôt qu’un « a: »).',
  'spf-no-address': 'Le nom du serveur n’a aucune adresse à vérifier.',
  'spf-refuses': 'Il n’autorise pas {addresses}.',
  'dkim-missing': 'Aucune clé DKIM publiée.',
  'dkim-next': 'Publiez-la : la nouvelle clé signe dès qu’elle est trouvée.',
  'dkim-other': 'La clé publiée n’est pas celle à publier.',
  'dmarc-missing': 'Aucune politique DMARC.',
  'dmarc-several': 'Plusieurs enregistrements DMARC : gardez-en un.',
  'dmarc-no-policy': 'L’enregistrement ne donne aucune politique (p=).',
  'dmarc-watches':
    'p=none ne fait qu’observer : quarantine ou reject empêche les autres d’envoyer au nom du domaine.',
  'dmarc-watches-inherited':
    'Héritée de {domain}. p=none ne fait qu’observer : quarantine ou reject empêche les autres d’envoyer au nom du domaine.',
  'dmarc-inherited': 'Héritée de {domain}.',
  'reverse-relay': 'Les mails partent par le relais : son DNS inverse est le sien.',
  'reverse-no-address':
    'Le nom du serveur n’a aucune adresse : son DNS inverse ne peut pas être vérifié.',
  'reverse-other':
    'Il nomme une autre machine : demandez à qui fournit {address} (l’hébergeur) de le régler sur {host}.',
  'reverse-set':
    'Demandez à qui fournit {address} (l’hébergeur) de régler son DNS inverse sur {host}.',
  listed:
    'Les adresses listées voient leurs mails refusés : demandez à chaque liste de les retirer.',
  'mta-sts-optional':
    'Facultatif : les expéditeurs chiffrent alors toujours. Il faut aussi https://mta-sts.{domain}/.well-known/mta-sts.txt (« version: STSv1 », « mode: enforce », « mx: {host} », « max_age: 604800 »).',
  'mta-sts-unread':
    'Son fichier de politique ne se lit pas à https://mta-sts.{domain}/.well-known/mta-sts.txt.',
  'mta-sts-mode': 'Mode {mode}.',
  'mta-sts-mx': 'Les lignes mx de la politique ne nomment pas {host}.',
  'tls-rpt-optional': 'Facultatif : les expéditeurs signalent alors leurs échecs de chiffrement.',
  'local-address':
    'L’adresse de l’application est locale : donnez au serveur un nom qui pointe vers lui, comme mail.exemple.fr.',
  proxied:
    '{host} passe par le relais de {proxy}, qui ne transporte aucun mail : ajoutez un enregistrement DNS seul (mail.exemple.fr) vers ce serveur, et donnez-lui ce nom.',
  'no-a-record': '{host} n’a pas d’enregistrement A : faites-le pointer vers ce serveur.',
  resolves: '{host} est {addresses}.',
  'ipv6-only': '{host} n’a qu’une adresse IPv6 : beaucoup de serveurs envoient en IPv4.',
  'through-relay': 'Les mails partent par le relais.',
  'resolve-first': 'Le nom du serveur doit d’abord répondre.',
  'reverse-failing':
    'Demandez à votre hébergeur de régler le DNS inverse de {addresses} sur {host} : Gmail refuse les mails sans cela.',
  'reverse-another': 'Il répond, mais nomme une autre machine que {host}.',
  'reverse-names': 'Il nomme {host}.',
  'no-relay': 'Aucun relais n’est réglé.',
  'relay-ok': '{host} accepte la connexion.',
  'port-open': 'Le port 25 sortant est ouvert.',
  'port-closed':
    'Le port 25 sortant est fermé (beaucoup d’hébergeurs le bloquent) : demandez à l’ouvrir, ou envoyez par un relais.',
  direct: 'Les mails vont droit à chaque serveur.',
  'nothing-to-check': 'Rien à vérifier.',
  unlisted: 'Sur aucune liste noire.',
  'server-listed': 'Listé : {entries}. Demandez à chaque liste de vous retirer.',
  'not-listening': 'Le serveur n’écoute pas.',
  listening:
    'À l’écoute : le port 25 de la machine hôte doit mener au port {port}, où le serveur écoute (Docker : ports « 25:{port} » sur son conteneur).',
  'port-25-silent':
    'Rien ne répond sur le port 25 de {host} ({address}) : le port 25 de la machine hôte doit mener au port {port}, où le serveur écoute (Docker : ports « 25:{port} » sur son conteneur), et le pare-feu doit le laisser entrer. Certaines connexions domestiques le bloquent.',
  'port-25-other':
    'Un autre serveur répond sur le port 25 de {host} ({address}) : « {greeting} ». Arrêtez-le, ou menez le port 25 au port {port}.',
  'port-25-ours': 'Le port 25 de {host} mène au serveur : les mails arrivent.',
};

export const CHECK_WORDS = { en, fr };

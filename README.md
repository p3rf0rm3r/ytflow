# YTFlow

Application de téléchargement YouTube prête pour la production.

## Installation
1. `npm install`
2. Créer un fichier `.env` à la racine contenant :
   ```
   PORT=3000
   ADMIN_TOKEN=votre_token_secret
   MAINTENANCE_MODE=false
   ```
3. `npm start`

## Fonctionnalités
- Internationalisation (i18n) avec support RTL (Arabe)
- Sécurité renforcée : CSP via Helmet, sanitize inputs (XSS), express-rate-limit
- Gestion de charge : Queue en mémoire (Map()), suppression chronométrée
- Interface premium : Animations, CSS variables, Dark mode
- SEO optimisé, Open Graph et conformité (DMCA, Privacy, Terms)

## Nginx
Le fichier `nginx.conf` fourni gère le reverse proxy SSL, la compression GZIP et la mise en cache stricte des assets pour un score Lighhouse maximal en performance mondiale.
# ytflow
# ytflow
# ytflow
# ytflow

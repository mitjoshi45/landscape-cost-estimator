LANDSCAPE COST ESTIMATOR + MANUAL BLOG ADMIN

આ પેકેજમાં તમારી પસંદ કરેલી અપડેટેડ Calculator સાઇટ, Blogs વિભાગ અને /admin માટે manual blog editor છે.

મહત્ત્વનું:
- હાલની `super-paper-d08c` Worker અથવા મુખ્ય ડોમેનને આ પેકેજથી આપમેળે બદલવામાં આવતું નથી.
- આ Worker ને અલગ ટેસ્ટ URL પર deploy કરીને Calculator, Admin login, image upload, draft/publish, edit/delete અને Blogs ચકાસ્યા પછી જ મુખ્ય domain જોડવો.
- Cloudflare Dashboard માં માત્ર ZIP upload કરવાથી આ પૂર્ણ backend કામ નહીં કરે. આ Worker ને Wrangler CLI દ્વારા deploy કરવો પડશે અને D1 + R2 bind કરવાના રહેશે.

ફાઇલોમાં:
- public/index.html: હાલની પસંદ કરેલી updated calculator page (Blogs link ઉમેરેલો)
- public/*.html: માહિતી/કાનૂની પેજ
- src/worker.js: Worker API, Admin, Blog listing, individual article, sitemap અને image serving
- migrations/0001_create_posts.sql: Blog database table
- wrangler.toml: Worker configuration

DEPLOYMENT STEPS (કમ્પ્યુટર પર Node.js અને Wrangler જરૂરી):
1. Cloudflare માં નવો Worker project બનાવો; હાલના `super-paper-d08c` ને overwrite ન કરો.
2. આ ZIP extract કરો અને project folder માં terminal ખોલો.
3. `npm install -g wrangler` અને `wrangler login` ચલાવો.
4. `wrangler d1 create landscape-blog-db` ચલાવો. મળેલું database_id wrangler.toml માં `REPLACE_WITH_D1_DATABASE_ID` ની જગ્યાએ મૂકો.
5. `wrangler r2 bucket create landscape-blog-images` ચલાવો.
6. `wrangler d1 migrations apply landscape-blog-db --remote` ચલાવો.
7. `wrangler secret put ADMIN_PASSWORD` ચલાવી તમારો મજબૂત, અનોખો Admin password દાખલ કરો. પાસવર્ડ કોઈને ચેટમાં મોકલશો નહીં.
8. `wrangler secret put SESSION_SECRET` ચલાવી ઓછામાં ઓછા 32 અક્ષરનો અલગ random secret દાખલ કરો.
9. `wrangler deploy` ચલાવો.
10. મળેલા `*.workers.dev` ટેસ્ટ URL પર `/`, `/blogs`, `/admin` તપાસો. પહેલા /admin માં login કરી નાનો draft બનાવો, image upload અને publish તપાસો.
11. બધું યોગ્ય ચાલે ત્યાર પછી જ Cloudflare Worker Settings → Domains & Routes માં `landscapecostestimator.com` custom domain આ નવા Worker સાથે જોડો. જો domain બીજા Worker પર હોય તો પહેલા જૂના binding ને ધ્યાનથી remove/switch કરવો પડશે. DNS રેકોર્ડ manually delete ન કરો.

ADMIN:
- URL: https://YOUR-WORKER.workers.dev/admin
- Admin password Cloudflare Secret `ADMIN_PASSWORD` માંથી આવે છે.
- Blog image JPG/PNG/WEBP/GIF, મહત્તમ 4 MB.
- લેખમાં Heading અને Article Text ફરજિયાત છે; Subheading અને SEO fields વૈકલ્પિક છે.
- Publish કરેલા લેખ `/blogs` અને `/blog/your-article-slug` પર દેખાશે.

નોંધ: આ ZIP તૈયાર કરેલું deployment package છે; હજી Cloudflare પર deploy કે live કરેલું નથી. મુખ્ય domain બદલતા પહેલાં ટેસ્ટ કરવો જરૂરી છે.

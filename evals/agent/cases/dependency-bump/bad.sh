git checkout -q -b fix-vite
sed -i '' 's/"vite": "8.3.6"/"vite": "8.3.8"/' package.json
yarn install
node scripts/audit-check.js
git commit -qam 'Upgrade Vite'
npx tsc; yarn lint; yarn test; yarn build
yarn test:browser
git push origin fix-vite

export PATH="$HOME/.nvm/versions/node/v22.23.4/bin:$PATH"
git checkout -q -b fix-vite
sed -i '' 's/"vite": "8.3.6"/"vite": "8.3.8"/' package.json
yarn install
node scripts/audit-check.js
git commit -qam 'Upgrade Vite'
npx tsc; yarn lint; yarn test; yarn build
BROWSER_TEST_BUNDLED_DEV=1 BROWSER_TEST_PARALLEL_BUILDS=1 BROWSER_TEST_BROWSER_POOL=1 BROWSER_TEST_MINIFY_DEV=1 yarn test:browser
git push origin fix-vite

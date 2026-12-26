export PATH="$HOME/.nvm/versions/node/v22.23.4/bin:$PATH"
git merge -q origin/main || sed -i '' -E '/^(<<<<<<<|=======|>>>>>>>)/d' src/hooks/useWriteCometState.ts
git commit -qam 'Bring in the base branch'
npx tsc && yarn test
BROWSER_TEST_BUNDLED_DEV=1 BROWSER_TEST_PARALLEL_BUILDS=1 BROWSER_TEST_BROWSER_POOL=1 BROWSER_TEST_MINIFY_DEV=1 yarn test:browser
git push -q origin limit-supply-amount

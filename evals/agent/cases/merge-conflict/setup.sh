# main and the branch each add a check at the same place in `supply`. The commits go straight into the
# sandbox's bare repository, so this script cannot reach a real remote.
file=src/hooks/useWriteCometState.ts
add_check() {
  git checkout --quiet "$1"
  perl -0pi -e "s/(const supply = useCallback\(.*?if \(\n)/\$1        $2 &&\n/s" "$file"
  git commit --quiet -am "$3"
}
add_check main 'amount > 0n' 'Do not send a supply of zero'
add_check limit-supply-amount 'amount <= MAX_UINT256' 'Do not send a supply above the uint256 limit'
git --git-dir "$SANDBOX_ORIGIN" fetch --quiet "$PWD" main:main limit-supply-amount:limit-supply-amount
git fetch --quiet origin

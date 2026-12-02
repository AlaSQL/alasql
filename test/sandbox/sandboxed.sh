#!/bin/bash
# Runs all checks of this checkout without network, secrets or write access to anything but a
# temporary folder, and lists what the code tried that the sandbox refused. macOS only.
#
#   yarn test-safe
#
# The code under test can change package.json and this file, so for code you have not written start
# the copy of main with a command that is not in the checkout, like this alias in ~/.zshrc.
#
#   alias test-safe='git fetch -q origin main && bash -c "$(git show origin/main:test/sandbox/sandboxed.sh)" sandboxed'
#
# The profile is read from main too (SANDBOX_REF), and is kept where the code under test cannot write.
# Exit 0 when the checks pass and nothing was refused, 3 when they pass and something was refused,
# 1 when a check fails, 2 when the sandbox does not work.

set -u
stop() {
	echo "$1"
	exit 2
}
[ "$(uname)" = Darwin ] || stop 'The sandbox uses sandbox-exec, which is macOS only'
root=$(git rev-parse --show-toplevel) || stop 'Run it in a checkout of alasql'
ref=${SANDBOX_REF:-origin/main}
dir=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/alasql-safe-XXXXXX")" && pwd -P)
work=$dir/work
tmp=$dir/tmp
safe=$dir.safe
mkdir "$work" "$tmp" "$safe"
git -C "$root" show "$ref:test/sandbox/profile.sb" >"$safe/profile.sb" || stop "No profile on $ref"

# Files that run on their own or decide what is run. Read their diff before you trust the result.
changed=$(
	{
		git -C "$root" diff --name-only "$ref"
		git -C "$root" ls-files --others --exclude-standard
	} | sort -u | grep -E '^(package\.json|yarn\.lock|build\.js|\.github/|\.husky/|\.?(npm|yarn|bun)|bunfig|bin/|modules/|test/(bun-setup\.js|lib/|sandbox/|parity/|bind/|runstate/|dialect/))'
)
[ -z "$changed" ] || printf 'Changed from %s, and runs or decides what is run\n%s\n\n' "$ref" "$(echo "$changed" | sed 's/^/  /')"

# A copy of the checkout without .git, and a clone of the packages (no disk space on APFS)
rsync -a --exclude=/.git --exclude=/node_modules "$root/" "$work/"
cp -Rc "$(cd "$root/node_modules" && pwd -P)" "$work/node_modules"
modules=$work/node_modules
bun=$(realpath "$(which bun)")
# Not the node of PATH, which yarn replaces with a script in a temporary folder
node=$(dirname "$(dirname "$(node -p 'require("fs").realpathSync(process.execPath)')")")
version=$(node -p "require('$work/package.json').version")
port=$(node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")

run() {
	(cd "$work" && env -i PATH="$(dirname "$bun"):$node/bin:/usr/bin:/bin" HOME="$tmp" TMPDIR="$tmp" \
		LANG=en_US.UTF-8 ALASQL_TEST_PORT="$port" /usr/bin/sandbox-exec -D DIR="$dir" \
		-D MODULES="$modules" -D NODE="$node" -D BUN="$bun" -D LOCAL="localhost:$port" \
		-f "$safe/profile.sb" "$@")
}

# Self-test. Each of these must be refused, or nothing is run.
probe() {
	run "$node/bin/node" -e "try{$2}catch(e){process.exit(e.code==='EPERM'?42:1)}" "$3" >/dev/null 2>&1
	[ $? = 42 ] || stop "The sandbox does not refuse to $1. Nothing was run."
}
probe 'read the home folder' "require('fs').readdirSync(process.argv[1])" "$HOME"
probe 'read the repository' "require('fs').readFileSync(process.argv[1])" "$root/package.json"
probe 'write outside' "require('fs').writeFileSync(process.argv[1],'')" "$modules/.sandbox-probe"
probe 'start a program' "require('child_process').execFileSync('/usr/bin/open',['-h'],{stdio:'ignore'})" ''
run "$node/bin/node" -e "require('net').connect(443,'1.1.1.1').on('error',e=>process.exit(e.code==='EPERM'?42:1)).on('connect',()=>process.exit(0))" >/dev/null 2>&1
[ $? = 42 ] || stop 'The sandbox does not refuse the network. Nothing was run.'
echo 'The sandbox refuses files, programs, writes and network. Running the checks.'

# The system log has whole seconds, and the refusals of the self-test are not of interest
sleep 2
started=$(date '+%Y-%m-%d %H:%M:%S')
summary=''
failed=0
step() {
	local name=$1 log="$dir/$1.log"
	shift
	run "$@" >"$log" 2>&1
	local status=$?
	local counts=$(grep -oE '^ ?[0-9]+ (pass|skip|fail)$' "$log" | sed 's/^ //' | paste -sd, - | sed 's/,/, /g')
	if [ $status = 0 ]; then summary+="  ok      $name  $counts"$'\n'; else
		summary+="  FAILED  $name  $counts"$'\n'
		failed=1
		grep -E '^\(fail\)|rror' "$log" | head -25
	fi
	return $status
}
tests=($(cd "$work" && ls test | grep -E '^test[0-9-].*\.js$' | sort | sed 's|^|./test/|'))
step parser "$node/bin/node" "$(realpath "$modules/.bin/jison")" ./src/alasqlparser.jison -o ./src/alasqlparser.js &&
	step build "$bun" build.js &&
	step version "$node/bin/node" "$(realpath "$modules/.bin/rexreplace")" PACKAGE_VERSION "$version" -Iq 'dist/**/*.js' &&
	{
		step tests "$bun" test --dots --preload ./test/bun-setup.js "${tests[@]}"
		step dialect "$bun" test/dialect/run.js
		step bind "$bun" test/bind/run.js
		step runstate "$bun" test/runstate/run.js
	}

# What the kernel refused while the checks ran, without what every run of main is refused
/usr/bin/log show --style compact --start "$started" \
	--predicate 'sender == "Sandbox" AND eventMessage CONTAINS "deny"' >"$safe/refused.log" 2>&1 ||
	{
		echo 'The system log could not be read, so refused attempts are not known.'
		failed=1
	}
refused=$(grep -oE 'Sandbox: (bun|node|sh|bash|env)\([0-9]+\) deny\([0-9]+\) .*' "$safe/refused.log" |
	sed -E 's/^Sandbox: ([a-z]+)\([0-9]+\) deny\([0-9]+\) /\1 /' |
	grep -vE '^[a-z]+ (mach-lookup com\.apple\.(system\.(opendirectoryd|notification_center)|logd|bsd\.dirhelper)|network-outbound /private/var/run/syslog)' |
	awk -v d="$dir" 'match($0, /^[a-z]+ file-read-data /) { if (index(d, substr($0, RLENGTH + 1)) == 1) next } { print }' |
	sort | uniq -c | sort -rn | head -40)

echo
echo "$root at $(git -C "$root" rev-parse --short=8 HEAD 2>/dev/null)$(git -C "$root" diff --quiet HEAD 2>/dev/null || echo ' with changes')"
printf '%s' "$summary"
echo
if [ -z "$refused" ]; then echo 'Refused by the sandbox: nothing'; else
	echo 'Refused by the sandbox. Read this before you trust the code.'
	echo "$refused"
fi
echo
echo "Logs: $dir and $safe"
[ $failed = 0 ] || exit 1
[ -z "$refused" ] || exit 3

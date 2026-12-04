#!/bin/bash
# Updates one service of the Docker VM to a new image: update.sh SERVICE [VERSION]
#
# Lives in the compose folder next to the compose file, owned by the Docker user. The helper script of the Update
# Center starts it as that user (never as root); it also works by hand. Does the steps of Teil B in
# homelab/updates/docker-updates.md: set the version (only with VERSION), pull, up -d, image prune -a -f, wait and
# show the state. Never pulls all services. The copy COMPOSE.bak of the compose file goes once the update is done or
# the old file is back; when up -d fails or the container does not run, it stays as the way back to the old version.
#
# Exit code 0: done; 1: a step failed (the output says which); 2: wrong arguments.

set -u
export LC_ALL=C

cd "$(dirname "$0")" || exit 1
# seconds after the start before the state counts, so a container that stops right away shows; tests set 0
WAIT=${UPDATE_SH_WAIT:-10}

fail() {
	echo "Error: $1" >&2
	exit "${2:-2}"
}

section() {
	echo "== $1 =="
}

[ $# -ge 1 ] && [ $# -le 2 ] || fail "usage: update.sh SERVICE [VERSION]"
service=$1
version=${2-}
[[ $service =~ ^[a-z0-9._-]+$ ]] || fail "character not allowed in the service name"
[ -z "$version" ] || [[ $version =~ ^[A-Za-z0-9._-]+$ ]] || fail "character not allowed in the version"
COMPOSE=
for f in compose.yaml compose.yml docker-compose.yaml docker-compose.yml; do
	[ -f "$f" ] && { COMPOSE=$f; break; }
done
[ -n "$COMPOSE" ] || fail "no compose file in $PWD" 1
docker compose config --services | grep -qxF "$service" || fail "unknown service: $service"

# The image as Docker reads it (variables filled in), from the block of this service in the config Docker prints
# (always two spaces per level; it may list services this one depends on, too).
compose_image() {
	docker compose config "$service" 2>/dev/null | awk -v s="  $service:" '
		$0 == "services:" { top = 1; next }
		/^[^ ]/ { top = 0; inside = 0 }
		top && $0 == s { inside = 1; next }
		inside && /^  [^ ]/ { exit }
		inside && /^    image: / { print $2; exit }
	'
}

# Line number, text before the value, quote, value and the rest of the line (split by |, which no image name has; a
# comment in the rest may hold one, so it comes last) of each "image:" line inside a block "<service>:", at any
# indentation; a block ends at the next line indented as far or less. The caller keeps the one that matches Docker.
image_lines() {
	awk -v s="$service:" '
		function indent(l) { match(l, /^ */); return RLENGTH }
		/^[ \t]*(#.*)?$/ { next }
		inside && indent($0) <= depth { inside = 0 }
		inside && $0 ~ /^ *image: *["\047]?[^"\047 #]+["\047]? *(#.*)?$/ {
			match($0, /^ *image: */); head = substr($0, 1, RLENGTH); rest = substr($0, RLENGTH + 1)
			q = substr(rest, 1, 1); if (q != "\"" && q != "\047") q = ""
			rest = substr(rest, length(q) + 1)
			match(rest, /^[^"\047 #]+/)
			print NR "|" head "|" q "|" substr(rest, 1, RLENGTH) "|" substr(rest, RLENGTH + 1 + length(q))
		}
		{ key = $0; sub(/^ */, "", key); sub(/ *(#.*)?$/, "", key) }
		key == s { inside = 1; depth = indent($0) }
	' "$COMPOSE"
}

# The one image line of the service whose value is the image Docker uses; empty when there is none or more than one
# (a variable in the tag, for example, never matches).
image_line() {
	local want lines
	want=$(compose_image)
	[ -n "$want" ] || return 0
	lines=$(image_lines | awk -F '|' -v w="$want" '$4 == w')
	[ "$(printf '%s' "$lines" | grep -c .)" = 1 ] && printf '%s\n' "$lines"
}

# image with a new tag: drops an old tag or digest, keeps a registry port (host:5000/name)
with_tag() {
	local name=${1%@*} last
	last=${name##*/}
	[[ $last == *:* ]] && name=${name%:*}
	echo "$name:$2"
}

section dienst
echo "dienst=$service"

if [ -n "$version" ]; then
	found=$(image_line)
	[ -n "$found" ] || fail "no single image: line with a fixed tag for the service $service in $COMPOSE" 1
	IFS='|' read -r line head quote old tail <<< "$found"
	new=$(with_tag "$old" "$version")
	echo "alt=$old"
	echo "neu=$new"
	cp -p "$COMPOSE" "$COMPOSE.bak" || fail "could not create the copy $COMPOSE.bak" 1
	# written back into the same file (same owner, mode and inode), same indentation, quotes and comment; the text goes
	# through the environment, since awk -v would read backslashes in a comment as escapes
	if ! TEXT="$head$quote$new$quote$tail" awk -v n="$line" 'NR == n { print ENVIRON["TEXT"]; next } { print }' "$COMPOSE.bak" > "$COMPOSE" ||
		[ "$(image_lines | awk -F '|' -v n="$line" '$1 == n { print $4 }')" != "$new" ]; then
		cp -p "$COMPOSE.bak" "$COMPOSE" && rm -f "$COMPOSE.bak"
		fail "could not set the version, old file restored" 1
	fi
fi

# the old file back from the copy, then the copy goes
restore() {
	if [ -n "$version" ]; then
		cp -p "$COMPOSE.bak" "$COMPOSE" && rm -f "$COMPOSE.bak" && echo "old $COMPOSE restored"
	fi
}

# the new version is in the compose file, but the service did not come up: the copy stays as the way back
keep_copy() {
	if [ -n "$version" ]; then
		echo "Note: the old $COMPOSE stays as $COMPOSE.bak"
	fi
}

section pull
if ! docker compose pull "$service" 2>&1; then
	restore
	exit 1
fi

section start
if ! docker compose up -d "$service" 2>&1; then
	keep_copy
	exit 1
fi

section aufraeumen
docker image prune -a -f 2>&1 || true

# a container that stops right after its start (e.g. without a network mount it needs: Exited (128)) shows only after a while
sleep "$WAIT"

section status
docker compose ps "$service" --format '{{.Service}}\t{{.Image}}\t{{.State}}\t{{.Status}}'
if [ "$(docker compose ps "$service" --format '{{.State}}')" != running ]; then
	section logs
	docker compose logs --tail 20 "$service" 2>&1
	keep_copy
	exit 1
fi

[ -z "$version" ] || rm -f "$COMPOSE.bak"

#!/usr/bin/env bash
# Real picture of the TV screen, native views and video included. Usage: tools/dev/tv-shot.sh out.png
set -e
printf 'gwsi-tool-screenshooter2 /tmp/tnshot.png\n' > /tmp/tnshot.sh
vega exec vda push /tmp/tnshot.sh /tmp/tnshot.sh
vega exec vda shell sh /tmp/tnshot.sh
vega exec vda pull /tmp/tnshot.png "$1"
vega exec vda shell rm /tmp/tnshot.png /tmp/tnshot.sh

#!/usr/bin/env bash
# Pruebas de heavy-turn, de a una. Las corre heavy-turn.test.mjs; a mano: scripts/test/heavy-turn.sh
set -u
cd "$(dirname "$0")" || exit 1
HT=$(dirname "$PWD")/heavy-turn
work=$(mktemp -d)
export HEAVY_TURN_DIR=$work/turns HEAVY_TURN_TURNS=1 HEAVY_TURN_MEMORY=none
unset HEAVY_TURN_HELD HEAVY_TURN_WAIT
trap 'rm -rf "$work"' EXIT
failed=0
check() { # nombre, esperado, obtenido
	if [[ $2 == "$3" ]]; then echo "ok    $1"; else echo "FALLA $1: esperaba «$2», dio «$3»"; failed=1; fi
}
has() { if [[ $3 == *"$2"* ]]; then echo "ok    $1"; else echo "FALLA $1: no dice «$2»: $3"; failed=1; fi; }
until_file() { for _ in $(seq 100); do [[ -e $1 ]] && return; sleep 0.1; done; echo "FALLA no apareció $1"; failed=1; }
free() { "$HT" --status | grep -c libre; }

check "pasa argumentos, entrada y salida tal cual" $'a b|*|\nhola' "$(echo hola | "$HT" sh -c 'printf "%s|" "$@"; echo; cat' x 'a b' '*')"
"$HT" sh -c 'exit 7'; check "devuelve el código del comando" 7 $?
"$HT" no-existe-este-comando 2>/dev/null; check "un comando que no existe da 127" 127 $?

# Tres a la vez: nunca dos juntos.
for n in 1 2 3; do
	"$HT" sh -c 'mkdir "$0/in" || echo juntos >>"$0/log"; sleep 0.5; rmdir "$0/in"; echo fin >>"$0/log"' "$work" 2>/dev/null &
done
wait
check "con un turno corren de a uno" "3 0" "$(grep -c fin "$work/log") $(grep -c juntos "$work/log")"

# Cada uno espera ver al otro: solo pasa si corren a la vez, sin medir tiempos.
for n in 1 2; do
	"$HT" --turns 2 sh -c 'touch "$0/par-$1"; for _ in $(seq 100); do [ -e "$0/par-$((3 - $1))" ] && echo visto >>"$0/par" && exit; sleep 0.1; done' "$work" $n &
done
wait
check "con dos turnos corren dos juntos" 2 "$(grep -c visto "$work/par" 2>/dev/null)"

"$HT" sh -c 'touch "$0/started"; sleep 20' "$work" & first=$!
until_file "$work/started"
has "dice quién tiene el turno" "turno 1 de 1: pid $first," "$("$HT" --status)"
said=$("$HT" --wait 1 touch "$work/never" 2>&1); check "con --wait se rinde con 75" 75 $?
has "avisa que espera" "espero un turno, 1 ocupado(s) (el primero, pid $first," "$said"
check "y no corre nada" no "$([[ -e $work/never ]] && echo sí || echo no)"
kill -KILL "$first"; wait "$first" 2>/dev/null; sleep 0.3
check "muerto con KILL, el turno queda libre" 1 "$(free)"

rm -f "$work/started"
"$HT" sh -c 'echo $$ >"$0/pid"; touch "$0/started"; exec sleep 20' "$work" & first=$!
until_file "$work/started"
kill -KILL "$first"; wait "$first" 2>/dev/null; sleep 0.3
check "y el comando muere con él" no "$(kill -0 "$(cat "$work/pid")" 2>/dev/null && echo sí || echo no)"

rm -f "$work/started"
"$HT" sh -c 'trap "echo corto >\"$0/trap\"; exit 9" TERM; touch "$0/started"; while :; do sleep 0.1; done' "$work" & first=$!
until_file "$work/started"
kill -TERM "$first"; wait "$first" 2>/dev/null
check "TERM le llega al comando" corto "$(cat "$work/trap" 2>/dev/null)"
check "y libera el turno" 1 "$(free)"

"$HT" sh -c 'sleep 3 >/dev/null 2>&1 &'
check "algo que queda en segundo plano no retiene el turno" 1 "$(free)"
check "un pedido dentro de otro no se traba" adentro "$(timeout 10 "$HT" "$HT" echo adentro)"
check "sin flock avisa y corre igual" "sí" "$(mkdir -p "$work/bin"; for c in bash sh getconf awk nice env echo sed; do ln -sf "$(type -P $c)" "$work/bin/$c"; done
	out=$(PATH=$work/bin "$HT" echo corrió 2>&1); [[ $out == *"falta flock"*corrió* ]] && echo sí || echo "$out")"
"$HT" --turns cero true 2>/dev/null; check "una opción mal escrita no corre nada" 64 $?
"$HT" --memory mucha true 2>/dev/null; check "ni un tamaño mal escrito" 64 $?

# Solo donde systemd de usuario existe y el tope de verdad llega al cgroup: en muchos CI y contenedores, no.
capped=$(systemd-run --user --scope --quiet --collect -p MemoryMax=64M sh -c 'cat "/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)/memory.max"' 2>/dev/null)
if [[ $capped == 67108864 ]]; then
	eat='$x = "a" x (60 << 20); print "entró\n"'
	said=$("$HT" --memory 40M perl -e "$eat" 2>&1); code=$?
	check "pasado el tope de memoria, el comando muere" 1 $((code == 137 || code == 143))
	has "y dice por qué" "pasado el tope de 40M" "$said"
	check "bajo el tope, corre" entró "$("$HT" --memory 300M perl -e "$eat" 2>&1)"
	check "con tope, los \$ del comando llegan tal cual" '$HOME $$ ${x}' "$("$HT" --memory 300M printf %s '$HOME $$ ${x}' 2>&1)"
	check "el tope automático se acepta" bien "$("$HT" --memory auto echo bien 2>&1)"
	rm -f "$work/started" "$work/pid"
	"$HT" --memory 200M sh -c 'sleep 20 & echo $! >"$0/pid"; touch "$0/started"; wait' "$work" & first=$!
	until_file "$work/started"
	kill -TERM "$first"; wait "$first" 2>/dev/null; sleep 0.3
	check "cortarlo corta también a los hijos del comando" no "$(kill -0 "$(cat "$work/pid")" 2>/dev/null && echo sí || echo no)"
else
	echo "salto el tope de memoria: systemd no lo permite acá"
fi
exit $failed

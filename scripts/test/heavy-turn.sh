#!/usr/bin/env bash
# Pruebas de heavy-turn, de a una. Las corre heavy-turn.test.mjs; a mano: scripts/test/heavy-turn.sh
set -u
cd "$(dirname "$0")" || exit 1
HT=$(dirname "$PWD")/heavy-turn
work=$(mktemp -d)
export HEAVY_TURN_DIR=$work/turns HEAVY_TURN_TURNS=1 HEAVY_TURN_MEMORY=none
unset HEAVY_TURN_HELD HEAVY_TURN_WAIT HEAVY_TURN_TIME HEAVY_TURN_PATIENCE HEAVY_TURN_MEMINFO HEAVY_TURN_MEM HEAVY_TURN_MEMORY_WAIT
trap 'rm -rf "$work"' EXIT
failed=0
check() { # nombre, esperado, obtenido
	if [[ $2 == "$3" ]]; then echo "ok    $1"; else echo "FALLA $1: esperaba «$2», dio «$3»"; failed=1; fi
}
has() { if [[ $3 == *"$2"* ]]; then echo "ok    $1"; else echo "FALLA $1: no dice «$2»: $3"; failed=1; fi; }
until_file() { for _ in $(seq 100); do [[ -e $1 ]] && return; sleep 0.1; done; echo "FALLA no apareció $1"; failed=1; }
free() { "$HT" --status | grep -c ^libre; }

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
	"$HT" --turns 2 --mem 50M sh -c 'touch "$0/par-$1"; for _ in $(seq 100); do [ -e "$0/par-$((3 - $1))" ] && echo visto >>"$0/par" && exit; sleep 0.1; done' "$work" $n &
done
wait
check "dos que dicen --mem corren juntos" 2 "$(grep -c visto "$work/par" 2>/dev/null)"

"$HT" sh -c 'touch "$0/started"; sleep 20' "$work" & first=$!
until_file "$work/started"
has "dice quién tiene el turno" "corre    pid $first, sh, hace" "$("$HT" --status)"
said=$("$HT" --wait 1 touch "$work/never" 2>&1); check "con --wait se rinde con 75" 75 $?
has "avisa que espera, y a quién" "espero un turno; corre sh (pid $first," "$said"
check "y no corre nada" no "$([[ -e $work/never ]] && echo sí || echo no)"
kill -KILL "$first"; wait "$first" 2>/dev/null; sleep 0.3
check "muerto con KILL, el turno queda libre" 1 "$(free)"

rm -f "$work/started"
"$HT" sh -c 'echo $$ >"$0/pid"; touch "$0/started"; exec sleep 20' "$work" & first=$!
until_file "$work/started"
kill -KILL "$first"; wait "$first" 2>/dev/null; sleep 2
check "y el comando muere con él" no "$(kill -0 "$(cat "$work/pid")" 2>/dev/null && echo sí || echo no)"

rm -f "$work/started"
"$HT" sh -c 'trap "echo corto >\"$0/trap\"; exit 9" TERM; touch "$0/started"; while :; do sleep 0.1; done' "$work" & first=$!
until_file "$work/started"
kill -TERM "$first"; wait "$first" 2>/dev/null
check "TERM le llega al comando" corto "$(cat "$work/trap" 2>/dev/null)"
check "y libera el turno" 1 "$(free)"

"$HT" sh -c 'sleep 3 >/dev/null 2>&1 &'
check "algo que queda en segundo plano no retiene el turno" 1 "$(free)"
check "un pedido dentro de otro no se traba" adentro "$(perl -e 'alarm 10; exec @ARGV' "$HT" "$HT" echo adentro)"
check "sin flock ni perl avisa y corre igual" "sí" "$(mkdir -p "$work/bin"; for c in bash sh getconf awk nice env echo sed uname date ps sleep sysctl vm_stat cat; do [[ -n $(type -P $c) ]] || continue; ln -sf "$(type -P $c)" "$work/bin/$c"; done
	out=$(PATH=$work/bin "$HT" echo corrió 2>&1); [[ $out == *"faltan flock y perl"*corrió* ]] && echo sí || echo "$out")"
"$HT" --turns cero true 2>/dev/null; check "una opción mal escrita no corre nada" 64 $?
"$HT" --memory mucha true 2>/dev/null; check "ni un tamaño mal escrito" 64 $?

# --- Una máquina de mentira de 8 GB (7800M a la vista), ---
export HEAVY_TURN_MEMINFO=$work/meminfo
unset HEAVY_TURN_TURNS HEAVY_TURN_MEMORY
box() { printf 'MemTotal: %s kB\nMemAvailable: %s kB\n' $(($1 * 1024)) $(($2 * 1024)) >"$work/meminfo.new"; mv "$work/meminfo.new" "$work/meminfo"; }
busy() { # nombre, opciones...: uno que corre hasta que aparece fin-nombre
	local tag=$1; shift
	"$HT" "$@" sh -c 'touch "$0/on-$1"; for _ in $(seq 600); do [ -e "$0/fin-$1" ] && exit; sleep 0.1; done' "$work" "$tag" 2>"$work/err-$tag" &
}
on() { [[ -e $work/on-$1 ]] && echo sí || echo no; }
until_status() { for _ in $(seq 100); do [[ $("$HT" --status) == *"$1"* ]] && return; sleep 0.1; done; echo "FALLA --status no llegó a decir «$1»: $("$HT" --status)"; failed=1; }

box 7800 5500
said=$("$HT" --mem 6900M touch "$work/never" 2>&1); check "lo que no entra nunca sale con 69 al instante" 69 $?
has "y dice en qué máquina entraría" "una máquina de 9G o más" "$said"
# --memory es solo un tope: nunca se rechaza, y ni la máquina llena lo deja sin correr.
check "--memory mayor que la máquina corre igual" bien "$("$HT" --memory 90G --wait 2 echo bien 2>/dev/null)"
box 7800 1100
said=$("$HT" --memory 4G --wait 1 echo bien 2>&1); check "con la máquina llena y --wait vencido, corre" 0 $?
has "y avisa" "arranco igual, con poca memoria" "$said"
said=$(HEAVY_TURN_MEMORY_WAIT=2 "$HT" --memory 8G echo bien 2>&1); check "sin --wait, vencida la espera, también" 0 $?
has "y avisa" "arranco igual, con poca memoria: en" "$said"
check "sin decir nada, ahí espera" 75 "$("$HT" --wait 1 true 2>/dev/null; echo $?)"
said=$(HEAVY_TURN_MEMORY_WAIT=2 "$HT" true 2>&1); check "y sin --wait la espera por memoria también termina" 75 $?
has "diciéndolo" "no corrí nada: en" "$said"
box 7800 5500; rm -f "$work"/on-* "$work"/fin-*
busy otro --mem 4G; until_file "$work/on-otro"
HEAVY_TURN_MEMORY_WAIT=1 busy turno; HEAVY_TURN_MEMORY_WAIT=1 busy memoria --mem 2G; sleep 4
check "por un heavy-turn, sea el turno o su memoria, espera sin límite" 2 "$("$HT" --status | grep -c '^espera')"
touch "$work"/fin-{otro,turno,memoria}; wait
box 7800 3000
check "con 3000M en una de 8 GB, sin decir nada, arranca" bien "$("$HT" --wait 1 echo bien 2>/dev/null)"
box 7800 5500
mkdir -p "$work/chico"; printf 'MemTotal: 16000000 kB\nMemAvailable: 9000000 kB\n' >"$work/chico/16"
has "hasta 8 GB deja 1 libre" "1.0G quedan siempre libres" "$("$HT" --status)"
has "desde ahí, 1,5" "1.5G quedan siempre libres" "$(HEAVY_TURN_MEMINFO=$work/chico/16 "$HT" --status)"
check "y no corre" no "$([[ -e $work/never ]] && echo sí || echo no)"

# El caso real: uno grande que no entra hoy, y otros livianos detrás.
busy grande --mem 5G; until_status "sh, hace"
sleep 1.5
check "5G con 5.4G disponibles y 1G de mínimo: espera" no "$(on grande)"
has "y dice que hace falta otra máquina o que se libere" "no alcanza ni cuando termine" "$(cat "$work/err-grande")"
check "uno liviano pasa mientras tanto" pasó "$("$HT" --mem 1G echo pasó 2>/dev/null)"
box 7800 6700; until_file "$work/on-grande"
check "cuando se libera memoria, corre" sí "$(on grande)"
check "lo prometido cuenta aunque no se haya gastado" 75 "$("$HT" --mem 1G --wait 1 true 2>/dev/null; echo $?)"
touch "$work/fin-grande"; wait

# Lado a lado, solo si todos dicen --mem. Con --memory o sin decir nada se toma el turno entero.
for way in "" "--memory 2G"; do
	box 24000 12000; rm -f "$work"/on-* "$work"/fin-*
	# shellcheck disable=SC2086
	busy solo $way; until_file "$work/on-solo"
	before=$("$HT" --status | grep '^corre' | sed 's/.*tope //')
	check "nadie entra al lado de uno con «${way}»: ni --mem" 75 "$("$HT" --mem 1G --wait 1 true 2>/dev/null; echo $?)"
	check "ni otro igual, con un turno" 75 "$("$HT" --memory 1G --turns 1 --wait 1 true 2>/dev/null; echo $?)"
	check "y su tope no se mueve" "$before" "$("$HT" --status | grep '^corre' | sed 's/.*tope //')"
	touch "$work/fin-solo"; wait; rm -f "$work"/on-* "$work"/fin-*
	busy vecino --mem 3G; until_file "$work/on-vecino"
	# shellcheck disable=SC2086
	check "y él no entra al lado de un --mem que solo reservó" 75 "$("$HT" $way --wait 1 true 2>/dev/null; echo $?)"
	# shellcheck disable=SC2086
	busy solo $way; until_status "(no dijo --mem)"
	check "mientras espera, no lo pasan los --mem que siguen llegando" 75 "$("$HT" --mem 1G --wait 2 true 2>/dev/null; echo $?)"
	touch "$work/fin-vecino"; until_file "$work/on-solo"
	check "le toca después" 1 "$("$HT" --status | grep -c '^corre')"
	touch "$work/fin-solo"; wait
done
# En una máquina grande, los que no dicen --mem siguen de a uno cada 4 núcleos y 8 GB, con su tope de siempre.
mkdir -p "$work/ocho"; printf '#!/bin/sh\n[ "$1" = _NPROCESSORS_ONLN ] && echo 8\n' >"$work/ocho/getconf"; chmod +x "$work/ocho/getconf"
(PATH=$work/ocho:$PATH; box 16000 14000; rm -f "$work"/on-* "$work"/fin-*
	busy a; busy b --memory 3G; until_file "$work/on-a"; until_file "$work/on-b"
	check "con 8 núcleos y 16 GB corren dos sin --mem" 2 "$("$HT" --status | grep -c '^corre')"
	check "cada uno con su tope" "tope 3.0G tope 6.8G " "$("$HT" --status | grep -o 'tope [0-9.]*G' | sort | tr '\n' ' ')"
	check "un tercero espera" 75 "$("$HT" --memory 1G --wait 1 true 2>/dev/null; echo $?)"
	touch "$work/fin-a"; for _ in $(seq 100); do [[ $("$HT" --status | grep -c '^corre') == 1 ]] && break; sleep 0.1; done
	check "con un turno libre, uno con --mem igual no se mezcla" 75 "$("$HT" --mem 1G --wait 1 true 2>/dev/null; echo $?)"
	check "y otro sin --mem entra" bien "$("$HT" --wait 2 echo bien 2>/dev/null)"
	touch "$work/fin-b"; wait; exit $failed) || failed=1

# Dos que llegan juntos: si no entran los dos, corre uno.
box 7800 5500; rm -f "$work"/on-* "$work"/fin-*
busy v1 --mem 3G; busy v2 --mem 3G; sleep 3
check "si juntos no entran, corre uno solo" 1 "$("$HT" --status | grep -c '^corre')"
touch "$work"/fin-{v1,v2}; wait
# Con --memory el tope es el pedido, haya lo que haya libre. Espera un poco de memoria antes de arrancar.
capped_at() { "$HT" --status | grep '^corre' | grep -o 'tope [0-9.]*[GM]'; }
for low in 300 2000; do
	box 7800 $low; rm -f "$work"/on-* "$work"/fin-*
	busy tope --memory 4G; sleep 2
	check "con ${low}M disponibles, --memory espera" no "$(on tope)"
	box 7800 5500; until_file "$work/on-tope"
	check "se liberan, y corre con el tope que pidió" "tope 4.0G" "$(capped_at)"
	box 7800 $low; sleep 3
	check "que no cambia mientras corre" "tope 4.0G" "$(capped_at)"
	touch "$work/fin-tope"; wait
	rm -f "$work"/on-* "$work"/fin-*
	HEAVY_TURN_MEMORY_WAIT=2 busy tope --memory 4G; until_file "$work/on-tope"
	check "si no se liberan, corre igual y con ese tope" "tope 4.0G" "$(capped_at)"
	touch "$work/fin-tope"; wait
done
box 7800 1700; check "si pide poco, espera solo eso" bien "$("$HT" --memory 600M echo bien 2>/dev/null)"
box 7800 5500; rm -f "$work"/on-* "$work"/fin-*
busy tope --memory 90G; until_file "$work/on-tope"
check "mayor que la máquina: el tope es el total menos el mínimo" "tope 6.6G" "$(capped_at)"
touch "$work/fin-tope"; wait
# Sin decir nada el tope sí sale de lo libre, y sube si después se libera más.
box 7800 3200; rm -f "$work"/on-* "$work"/fin-*
busy tope; until_file "$work/on-tope"; until_status "tope 2.1G"
box 7800 5500; until_status "tope 4.3G"
check "sin decir nada, el tope sube cuando la máquina se libera" "tope 4.3G" "$(capped_at)"
touch "$work/fin-tope"; wait

# En orden de llegada, siempre.
box 7800 5500
rm -f "$work"/on-* "$work"/fin-*; : >"$work/orden"
busy tapa --turns 1 --mem 1G; until_file "$work/on-tapa"
for n in 1 2 3 4 5; do
	"$HT" --turns 1 --mem 1G sh -c 'echo "$1" >>"$0/orden"' "$work" $n 2>/dev/null &
	for _ in $(seq 100); do [[ $("$HT" --status | grep -c espera) == "$n" ]] && break; sleep 0.1; done
done
touch "$work/fin-tapa"; wait
check "por orden de llegada" "1 2 3 4 5" "$(tr '\n' ' ' <"$work/orden" | sed 's/ $//')"

# Un pedido que termina justo mientras otro lo mira no hace caer al que mira: su archivo desaparece entre que se
# comprueba que vive y se lee.
if command -v flock >/dev/null; then
	rm -rf "$HEAVY_TURN_DIR"; mkdir -p "$HEAVY_TURN_DIR" "$work/falso-flock"
	real_flock=$(type -P flock)
	printf '#!/bin/sh\n[ "$*" = "-s -w 0 6" ] && [ -n "${ROMPE_ARCHIVO:-}" ] && rm -f "$ROMPE_ARCHIVO"\nexec %s "$@"\n' "$real_flock" >"$work/falso-flock/flock"
	chmod +x "$work/falso-flock/flock"
	: >"$HEAVY_TURN_DIR/t-000000001"
	( exec 8<"$HEAVY_TURN_DIR/t-000000001"; flock -x 8
		printf 'run\t%s\t%s\t1\t1\t0\td\totro\n' "$$" "$(date +%s)" >"$HEAVY_TURN_DIR/t-000000001"
		touch "$work/listo"
		for _ in $(seq 100); do [[ -e $HEAVY_TURN_DIR/t-000000001 ]] || break; sleep 0.1; done ) &
	until_file "$work/listo"
	rm -f "$work/despues"
	out=$(PATH=$work/falso-flock:$PATH ROMPE_ARCHIVO="$HEAVY_TURN_DIR/t-000000001" "$HT" --mem 1G sh -c 'touch "$0/despues"' "$work" 2>&1); code=$?
	check "si el archivo de otro desaparece mientras lo mira, el pedido corre igual" "0 sí" "$code $([[ -e $work/despues ]] && echo sí || echo no)"
	wait
	rm -rf "$HEAVY_TURN_DIR" "$work/listo"
fi

# Los livianos no se le adelantan para siempre a uno grande.
rm -f "$work"/on-* "$work"/fin-*; box 7800 5000
busy uno --mem 2G; until_file "$work/on-uno"
HEAVY_TURN_PATIENCE=2 busy grande --mem 3G; until_status "necesita 3.0G"
check "recién llegado, otro se le adelanta" pasó "$(HEAVY_TURN_PATIENCE=2 "$HT" --mem 1G echo pasó 2>/dev/null)"
sleep 2.5
said=$(HEAVY_TURN_PATIENCE=2 "$HT" --mem 1G --wait 1 true 2>&1); check "pasado un rato, ya no" 75 $?
has "y dice por qué" "antes le toca al pid" "$said"
touch "$work/fin-uno"; until_file "$work/on-grande"
touch "$work/fin-grande"; wait

# Lo que dejó escrito otro no se ejecuta ni cuenta si está muerto.
printf 'run\tx[$(touch %s/malo)]\t1\t9000\t9000\t0\td\tmalo\n' "$work" >"$HEAVY_TURN_DIR/t-000000900"
check "un pedido muerto o raro no estorba" bien "$("$HT" --mem 1G echo bien 2>/dev/null)"
check "ni ejecuta nada" no "$([[ -e $work/malo ]] && echo sí || echo no)"
check "un secreto en los argumentos no se muestra" 0 "$("$HT" --mem 1G sh -c '"$0" --status; "$0" --report' "$HT" clave-secreta 2>&1 | grep -c clave)"

# El tiempo cuenta desde que corre.
said=$("$HT" --mem 1G --time 6s sh -c 'trap "" TERM; sleep 60 & echo $! >"$0/hijo"; sleep 60' "$work" 2>&1); check "pasado su tiempo lo corta con 124" 124 $?
has "avisa antes" " s corriendo; en " "$said"
has "y dice cómo darle más" "heavy-turn --mem 1G --time 1m sh -c" "$said"
check "y no quedan hijos" no "$(kill -0 "$(cat "$work/hijo")" 2>/dev/null && echo sí || echo no)"

# Un hijo que no hace caso a TERM no queda vivo con el turno libre.
rm -f "$work/started"
"$HT" --memory 1G sh -c '(trap "" TERM; echo ya >"$0/started"; while :; do sleep 1; done) & echo $! >"$0/terco"; wait' "$work" 2>"$work/err-terco" & first=$!
until_file "$work/started"; sleep 1; kill -TERM "$first"; sleep 3
check "cortado, el turno sigue tomado mientras quede un hijo" 1 "$("$HT" --status | grep -c '^corre')"
wait "$first" 2>/dev/null
check "a los 10 s lo mata" no "$(kill -0 "$(cat "$work/terco")" 2>/dev/null && echo sí || echo no)"
has "lo dice" "quedaban procesos 10 s después" "$(cat "$work/err-terco")"
check "y recién ahí queda libre" 1 "$(free)"

# El hook de las firmas de ael no conoce las opciones nuevas: se rechazan.
"$HT" --mem 1G -- npx -y @0xff-ai/ael check --yes 2>/dev/null; check "--mem adelante de ael no corre" 64 $?
"$HT" --time 5m sh -c 'cd x && ael lock' 2>/dev/null; check "ni escondido en un sh" 64 $?
check "con --memory, ael sí corre" "lock" "$(PATH=$work/fake:$PATH; mkdir -p "$work/fake"; printf '#!/bin/sh\necho "$1"\n' >"$work/fake/ael"; chmod +x "$work/fake/ael"; "$HT" --memory 1G ael lock 2>/dev/null)"

# Convive con la versión anterior, que toma turn-1 para ella sola.
if command -v flock >/dev/null; then
	(exec 9<"$HEAVY_TURN_DIR/turn-1"; flock -n 9; touch "$work/antes"; sleep 4) & until_file "$work/antes"
	said=$("$HT" --mem 1G --wait 1 true 2>&1); check "espera a uno de la versión anterior" 75 $?
	has "y lo dice" "versión anterior" "$said"
	wait
	busy nuevo --mem 1G; rm -f "$work"/fin-nuevo; until_file "$work/on-nuevo"
	check "y el de antes espera a los nuevos" 1 "$(flock -n "$HEAVY_TURN_DIR/turn-1" true; echo $?)"
	touch "$work/fin-nuevo"; wait
fi

# Sin el tope del kernel, el vigilante. Un systemd-run que falla es como no tenerlo.
printf '#!/bin/sh\nexit 1\n' >"$work/fake/systemd-run"; chmod +x "$work/fake/systemd-run"
said=$(PATH=$work/fake:$PATH "$HT" --mem 40M --time 5m sh -c 'perl -e "\$x = q(a) x (90 << 20); sleep 20"; echo siguió' 2>&1); check "sin systemd, el que se pasa muere" 137 $?
has "con lo que usó" "lo cortó su tope de memoria: llegó a usar" "$said"
has "y el comando para repetirlo" "heavy-turn --mem 1G --time 5m sh -c" "$said"
check "y no sigue" 0 "$(grep -c '^siguió' <<<"$said")"
check "no quedan archivos de turnos" 0 "$(find "$HEAVY_TURN_DIR" -name '[tewg]-*' | grep -c .)"
unset HEAVY_TURN_MEMINFO

# Con el tope puesto en una máquina casi llena, no propone acá un número que no va a entrar.
export HEAVY_TURN_MEMINFO=$work/meminfo; box 7800 1400
said=$(PATH=$work/fake:$PATH HEAVY_TURN_MEMORY_WAIT=1 "$HT" --memory 600M perl -e '$x = "a" x (700 << 20); sleep 20' 2>&1)
has "si más no entra acá, propone otra máquina" "en esta máquina no entra con más: probá en una de" "$said"
unset HEAVY_TURN_MEMINFO

# Solo donde systemd de usuario existe y el tope de verdad llega al cgroup: en muchos CI y contenedores, no.
capped=$(systemd-run --user --scope --quiet --collect -p MemoryMax=64M sh -c 'cat "/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)/memory.max"' 2>/dev/null)
if [[ $capped == 67108864 ]]; then
	eat='$x = "a" x (60 << 20); print "entró\n"'
	said=$("$HT" --memory 40M perl -e "$eat" 2>&1); code=$?
	check "pasado el tope de memoria, el comando muere" 1 $((code == 137 || code == 143))
	has "y dice por qué" "lo cortó su tope de memoria: llegó a usar 40M" "$said"
	has "y cómo repetirlo, o en qué máquina" "--mem 1G" "$said"
	check "bajo el tope, corre" entró "$("$HT" --memory 300M perl -e "$eat" 2>&1)"
	check "con tope, los \$ del comando llegan tal cual" '$HOME $$ ${x}' "$("$HT" --memory 300M printf %s '$HOME $$ ${x}' 2>&1)"
	# Con poca memoria libre espera, y está bien.
	said=$("$HT" --memory auto --wait 5 echo bien 2>/dev/null); code=$?
	check "el tope automático se acepta, o espera memoria" sí "$([[ $said == bien || $code == 75 ]] && echo sí || echo "$code $said")"
	rm -f "$work/started" "$work/pid"
	"$HT" --memory 200M sh -c 'sleep 20 & echo $! >"$0/pid"; touch "$0/started"; wait' "$work" & first=$!
	until_file "$work/started"
	kill -TERM "$first"; wait "$first" 2>/dev/null; sleep 0.3
	check "TERM con tope corta también a los hijos del comando" no "$(kill -0 "$(cat "$work/pid")" 2>/dev/null && echo sí || echo no)"
	rm -f "$work/started"
	said=$("$HT" --memory 60M sh -c 'perl -e "\$x = q(a) x (90 << 20)"; exit 3' 2>&1)
	has "si muere un hijo y no el comando, también lo dice" "lo cortó su tope de memoria" "$said"
	# Los hijos que ignoran TERM: systemd les daría 90 segundos. Cortado por alguien, y muerto por su tope.
	rm -f "$work/started"
	"$HT" --memory 200M sh -c '(trap "" TERM; echo ya >"$0/started"; while :; do sleep 1; done) & echo $! >"$0/terco"; wait' "$work" 2>/dev/null & first=$!
	until_file "$work/started"; kill -TERM "$first"; sleep 3
	check "con cgroup, cortado, el turno sigue tomado mientras quede un hijo" 1 "$("$HT" --status | grep -c '^corre')"
	began=$SECONDS; wait "$first" 2>/dev/null
	check "a los 10 s lo mata y lo suelta" "no 1 1" "$(kill -0 "$(cat "$work/terco")" 2>/dev/null && echo sí || echo no) $(free) $((SECONDS - began < 12))"
	began=$SECONDS
	"$HT" --memory 60M sh -c '(trap "" TERM; while :; do sleep 1; done) & echo $! >"$0/terco"; perl -e "\$x = q(a) x (90 << 20)"; exit 3' "$work" 2>/dev/null
	check "muerto por su tope, no deja hijos con el turno libre" no "$(kill -0 "$(cat "$work/terco")" 2>/dev/null && echo sí || echo no)"
	check "ni tarda los 90 s de systemd" sí "$( ((SECONDS - began < 20)) && echo sí || echo no)"
	# Un proceso que se muda de cgroup, como Chrome: se cierra al terminar, y el de otro no se toca.
	move='systemd-run --user --scope --quiet --collect --unit="app-prueba-$1.scope" sleep 100 >/dev/null 2>&1 &'
	sh -c "$move" x "ajeno-$$"; sleep 1
	"$HT" --memory 200M sh -c "$move sleep 4" x "mio-$$" 2>/dev/null
	alive() { systemctl --user is-active --quiet "app-prueba-$1-$$.scope" && echo vivo || echo cerrado; }
	check "el que se mudó de cgroup no queda con el turno libre" "cerrado vivo" "$(alive mio) $(alive ajeno)"
	systemctl --user stop "app-prueba-ajeno-$$.scope" 2>/dev/null
	# Un Chrome de verdad, con otro ajeno abierto. Se muda si encuentra a systemd en el D-Bus de la sesión.
	for chrome in google-chrome google-chrome-stable chromium chromium-browser ""; do command -v "$chrome" >/dev/null && break; done
	if [[ -n $chrome ]]; then
		export DBUS_SESSION_BUS_ADDRESS=${DBUS_SESSION_BUS_ADDRESS:-unix:path=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/bus}
		flags='--no-sandbox --disable-gpu --no-first-run --user-data-dir="$0/$2" about:blank'
		count() { pgrep -fc -- "--user-data-dir=$work/$1"; }
		main() { pgrep -fo -- "chrome.*--user-data-dir=$work/$1"; }
		for look in --headless=new xvfb; do
			if [[ $look == xvfb ]]; then
				command -v xvfb-run >/dev/null || { echo "salto Chrome con ventana: no hay xvfb"; continue; }
				open="xvfb-run -a \"\$1\" $flags >/dev/null 2>&1 &"
			else open="\"\$1\" $look $flags >/dev/null 2>&1 &"; fi
			sh -c "$open" "$work" "$chrome" ajeno; sleep 4
			for end in solo cortado; do
				rm -f "$work/started"
				"$HT" --memory 1500M sh -c "$open sleep 8"'; touch "$0/started"; [ "$3" = solo ] || sleep 60' "$work" "$chrome" "mio-$end" $end 2>/dev/null & first=$!
				sleep 5; at=$(sed 's/.*[/]//' "/proc/$(main "mio-$end")/cgroup" 2>/dev/null)
				until_file "$work/started"; [[ $end == solo ]] || kill -TERM "$first"
				wait "$first" 2>/dev/null
				if [[ $at == app-*.scope ]]; then
					check "Chrome $look en $at, $end: se cierra el del comando y no el ajeno" "0 sí" "$(count "mio-$end") $( (($(count ajeno) > 0)) && echo sí || echo no)"
				else echo "salto Chrome $look $end: acá no se muda ($at), quedan $(count "mio-$end"), ajeno $(count ajeno)"; fi
				pkill -KILL -f -- "--user-data-dir=$work/mio-$end"
			done
			pkill -KILL -f -- "--user-data-dir=$work/ajeno"; sleep 1
		done
	else echo "salto Chrome: no hay"; fi
	"$HT" --memory 200M sh -c 'exit 7'; check "con tope, devuelve el código del comando" 7 $?
	check "y le llega la entrada" hola "$(echo hola | "$HT" --memory 200M cat)"
else
	echo "salto el tope de memoria: systemd no lo permite acá"
fi
exit $failed

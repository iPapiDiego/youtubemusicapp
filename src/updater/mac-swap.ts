/**
 * Cambia la app de macOS cuando el proceso ya ha muerto. Script fijo: todo
 * entra como argumento, nada se interpola.
 *
 * $1 pid  $2 app preparada  $3 app destino  $4 copia de la anterior
 * $5 reabrir (0|1)  $6 segundos máximos de espera
 */
export const MAC_SWAP_SCRIPT = `#!/bin/bash
set -u
pid="$1"
staged="$2"
target="$3"
backup="$4"
relaunch="$5"
max="$6"

reopen() {
  if [ "$relaunch" = "1" ]; then
    open "$target"
  fi
}

ticks=0
while kill -0 "$pid" 2>/dev/null; do
  if [ "$ticks" -ge "$((max * 10))" ]; then
    rm -rf -- "$staged"
    exit 1
  fi
  sleep 0.1
  ticks=$((ticks + 1))
done

# Sin app preparada, o con una copia previa que no es nuestra: no se toca nada.
if [ ! -d "$staged" ] || [ -e "$backup" ]; then
  reopen
  exit 2
fi

if ! mv -- "$target" "$backup"; then
  rm -rf -- "$staged"
  reopen
  exit 3
fi

if mv -- "$staged" "$target"; then
  rm -rf -- "$backup"
  reopen
  exit 0
fi

# Lo que haya ahora en el destino es un resto del mv fallido. La copia solo se
# mueve de vuelta, nunca se borra.
rm -rf -- "$target"
mv -- "$backup" "$target"
rm -rf -- "$staged"
reopen
exit 4
`;

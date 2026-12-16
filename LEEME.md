# 40 · Caída y Limpia (en línea, 2 jugadores)

Juego de 40 ecuatoriano para jugar uno contra uno desde el navegador del celular.
El servidor valida todas las reglas, así que nadie puede hacer trampa ni ver la mano del rival.

## Modos de juego

- **Buscar partida rápida**: te empareja con el primero que también esté buscando.
- **Crear sala**: genera un código de 4 caracteres y un link para compartir por WhatsApp.
- **Unirme**: escribes el código que te pasó tu amigo.
- **Misma Wi-Fi sin internet**: corres el servidor en tu PC y los celulares entran por la IP local.

Si a alguien se le cae la conexión, tiene 5 minutos para volver; al reabrir la página recupera su mano.

## Reglas implementadas (a todo rigor)

| Jugada | Puntos |
|---|---|
| Caída (levantar por igual la carta que el rival acaba de tirar) | 2 |
| Limpia (dejar la mesa vacía) | 2 |
| Caída y limpia | 4 (o 2, se elige al crear la sala) |
| Ronda (3 cartas iguales al recibir) | 4 (o 2, se elige al crear la sala) |
| Caída a una carta de la ronda del rival | 10 |
| Cuatro cartas iguales al recibir | Gana la partida |
| Cartones: 20 cartas | 6, y luego 21-22 = 8, 23-24 = 10… |
| Nadie llega a 20 cartones | 2 para el que tenga más (empate: el que no repartió) |

- Se levanta por **carta igual** (una) o por **suma** de 2 o más cartas A-7. Las figuras no suman.
- Después de levantar va la **escalera** hacia arriba sin saltos: A-2-3-4-5-6-7-J-Q-K.
- **Tú eliges** qué cartas levantar. Si dejas escalera olvidada, el rival puede **robarla** en su turno.
- No hay caída sobre la última carta del reparto anterior.
- Con **30 o más** ya no se cobra ronda ni caída a la ronda.
- **38 que no juega:** con 38 solo se gana con una caída (no cuentan limpia ni cartones).
- Las cartas que sobran en la mesa al final de la mano no son de nadie.
- Gana el primero en llegar a **40**.
- **Opciones antes de empezar:** "Iluminar jugadas" (con ayuda / sin ayuda) marca en verde lo que te puedes llevar y en rojo la caída; "Botón de pista 💡" (sí / no) selecciona la mejor jugada.
- Cada jugada se anima: la carta se ve caer en la mesa y luego las cartas levantadas vuelan hacia quien se las lleva.

---

## Opción A: publicarlo gratis en Render (para jugar desde cualquier lugar)

1. Crea una cuenta en **github.com** y crea un repositorio nuevo (por ejemplo `cuarenta`).
2. Sube **todo el contenido de esta carpeta** al repositorio (botón *Add file → Upload files*), **menos** la carpeta `node_modules` si existe.
3. Crea una cuenta en **render.com** (puedes entrar con tu cuenta de GitHub).
4. En Render: **New → Web Service** → elige tu repositorio.
5. Configura:
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free
6. Presiona **Deploy**. En 2-3 minutos te da un link tipo `https://cuarenta-xxxx.onrender.com`.
7. Abre ese link en los dos celulares. Para que parezca app: en el navegador, *Agregar a pantalla de inicio*.

> El plan gratis de Render "duerme" el servidor si nadie lo usa por un rato.
> La primera vez que entres puede tardar hasta 1 minuto en despertar (la página te avisa).
> Mientras están jugando no se duerme.

Para actualizar el juego, sube los archivos nuevos a GitHub y Render lo vuelve a publicar solo.

## Opción B: jugar en la misma Wi-Fi (sin internet)

1. Instala **Node.js** (versión LTS) desde nodejs.org en tu PC.
2. Doble clic en **`iniciar-en-mi-pc.bat`** (la primera vez instala lo necesario; para eso sí necesita internet una vez).
3. La ventana muestra algo como:
   `Desde los celulares (misma Wi-Fi): http://192.168.1.25:3000`
4. Abre esa dirección en los dos celulares conectados al mismo Wi-Fi.
5. Si Windows pregunta por el Firewall, permite el acceso en **redes privadas**.

La PC debe quedarse encendida con la ventana abierta mientras juegan.

---

## Para programadores

```
npm install
npm start          # servidor en http://localhost:3000
npm test           # reglas + partidas simuladas por red
```

- `public/engine.js`: motor de reglas (lo usan el servidor y el navegador).
- `server.js`: Express + Socket.IO, salas, emparejamiento, reconexión, chat.
- `public/app.js`, `index.html`, `styles.css`: la interfaz para celular.
- Puerto configurable con la variable `PORT`.

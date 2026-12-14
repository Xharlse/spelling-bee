# Spelling Bee Practice

App web para practicar deletreo en inglés en un iPad: escucha la palabra, la
deletrea en voz alta y la app compara lo que entendió letra por letra.

Lista incluida: **270 palabras de 3rd Grade — Interschool Spelling Bee**
(Colegio Regional Bilingüe Green School).

Pensada para primaria, sin cuentas y sin servidor: la lista de palabras y el
progreso viven en el dispositivo.

## Cómo funciona una sesión

1. Se elige la velocidad de la voz y se toca **Start practice**.
2. La app baraja las 270 palabras. Cada una aparece una sola vez en la primera pasada.
3. La app pronuncia una palabra en inglés sin mostrarla.
4. El niño pulsa el micrófono y usa el formato de Spelling Bee:
   **“answer, A, N, S, W, E, R, answer”**.
5. La app muestra lo que entendió en un campo editable (se puede corregir o escribir).
6. Al comprobar, compara letra por letra: aciertos en verde, letras distintas en rojo,
   letras que faltaron en gris.
7. Las palabras incorrectas pasan a **Review time**, ordenadas primero las más débiles.
8. **Stop practice** detiene en cualquier momento y regresa al resumen. La palabra
   en curso no se cuenta como error si todavía no fue comprobada.

Durante la práctica se muestran contadores en vivo: mostradas, restantes, correctas al
primer intento, con pista, incorrectas, pendientes de repaso y no respondidas.

El reconocimiento convierte nombres hablados a letras: `see ay tee` → `CAT`,
`double u` → `W`, `double l` → `LL`, e ignora muletillas como *"capital"* o
*"A as in apple"*. La palabra repetida al principio y al final se usa como envoltorio
y no forma parte del deletreo. Las letras equivocadas **no** se corrigen solas.

Decir únicamente la palabra en voz alta no cuenta como respuesta: el niño debe
deletrear. La respuesta escrita a mano sí se acepta.

## Comandos

```bash
npm install
npm run dev      # desarrollo en http://localhost:5173
npm run test     # pruebas de lógica y reconocimiento (18 pruebas)
npm run build    # compila a dist/
npm run preview  # sirve dist/ en http://localhost:4173
npm run lint
```

`npm run check` ejecuta pruebas y build juntos.

## Abrirla en el iPad

Ya está publicada: **https://xharlse.github.io/spelling-bee/**

![Código QR de la app](docs/ipad-qr.png)

Escanéalo con la cámara del iPad para abrirla directamente.

El micrófono del navegador solo funciona en **HTTPS**, así que esta URL es la
que se usa en el iPad. Para dejarla con icono propio:

1. Abrir la URL en **Safari**.
2. Tocar **Compartir** (el cuadro con la flecha hacia arriba).
3. Elegir **Añadir a pantalla de inicio** y confirmar con **Añadir**.

El icono de la abeja queda en la pantalla de inicio y abre la app a pantalla
completa, sin barra de Safari. Es un paso que Apple exige hacer en el propio
dispositivo: no se puede instalar un icono de iOS desde otra máquina.

### Publicar cambios

Cada `git push` a `main` compila, corre las pruebas y publica en GitHub Pages
mediante `.github/workflows/deploy.yml`. La app se sirve bajo el subdirectorio
`/spelling-bee/` (ver `base` en `vite.config.ts` y las rutas relativas del
manifest y del service worker).

### Probar la voz primero

En la pantalla de inicio hay una tarjeta **Voice test**. Antes de practicar en serio:

1. Tocar **Tap & spell** y decir el alfabeto en inglés.
2. Revisar el campo "Lo que entendió" y ver si las letras se distinguen.
3. Si Safari no reconoce bien, usar el **micrófono del teclado del iPad** sobre el
   campo de respuesta (dictado de iOS) o escribir las letras. La app acepta las tres formas.

El reconocimiento de Safari puede usar un servicio del navegador y necesitar internet.
La app **no guarda audios**: solo el texto de lo que entendió, y ni eso se envía a ningún lado.

## Cargar la lista de la escuela

La app ya incluye las 270 palabras del examen (las dos hojas escaneadas) en `src/lib/wordlist.ts`.

En **Parent tools**:

- Pegar las palabras (una por línea, separadas por comas o espacios) y pulsar
  **Replace list** o **Add to current list**.
- O abrir un archivo `.txt` / `.csv`.
- **Restore school list** vuelve a las 270 palabras del examen.
- **Export progress** descarga un JSON con palabras y estadísticas.
- **Reset progress** borra las estadísticas sin tocar la lista.

La lista se normaliza: se ignoran duplicados y caracteres que no sean letras.
Ojo con las cuatro entradas de dos palabras (`credit card`, `iced tea`,
`Pacific Ocean`, `question mark`): si se vuelven a importar desde un texto, el
importador las separa en dos palabras; en la lista incluida se conservan
completas y se comparan solo por letras.

## Estructura

```
src/
  App.tsx              pantallas (inicio, práctica, resultados) y estado
  App.css              estilos para tablet, botones grandes
  lib/wordlist.ts      las 270 palabras del examen
  lib/spelling.ts      normalización del deletreo, comparación, repaso, importación
  lib/spelling.test.ts pruebas de la lógica (node --test)
  lib/speech.ts        voz en inglés y reconocimiento (SpeechRecognition / webkitSpeechRecognition)
public/
  manifest.webmanifest PWA instalable
  sw.js                caché del shell para abrirla sin conexión
  icon.svg             icono de la app
  apple-touch-icon.png icono de pantalla de inicio del iPad
```

## Límites conocidos

- El reconocimiento de letras depende del motor del navegador; letras como B/D, M/N
  o P/T pueden confundirse. Por eso lo entendido siempre se puede corregir antes de comprobar.
- La voz en inglés depende de las voces instaladas en iOS; si suena raro, revisar
  Ajustes → Accesibilidad → Contenido hablado → Voces → Inglés.
- El progreso es local a cada dispositivo y cada navegador; no hay sincronización.

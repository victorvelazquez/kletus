# Puerta de calidad: cómo se construiría desde cero

17 de diciembre de 2026 · Victor Velázquez

**Nombre:** la herramienta se llama **Kletus** y su comando es `kletus` (decidido el 19 de diciembre de 2026). En este documento, «la puerta» es la parte de Kletus que controla la calidad de cada cambio.

La herramienta sería un paquete de línea de comandos en TypeScript que se instala una vez en la máquina y que ningún repo lleva como dependencia, que corre igual en la máquina del agente y en GitHub Actions, y que deja en cada PR un veredicto: fusionar, devolver al agente o llamar a una persona. Este documento describe cómo se construiría sin partir de ninguna herramienta previa; las reglas que aplica están en el [diseño de referencia](reference-design.md), y acá se citan por su identificador.

## A simple vista

![La puerta corre en dos lugares: junto al agente y en el CI](img/architecture.svg)

El agente y el CI llaman al mismo paquete; el paquete usa las herramientas que el repo ya tiene, consulta a un revisor externo y deja todo en Git y GitHub. La persona solo recibe un resumen cuando la puerta escala.

## Decisiones técnicas

Cada parte se construye con lo más simple que cumpla el principio que le toca; nada de esto exige un servidor propio.

| Parte | Elección | Por qué |
| --- | --- | --- |
| Lenguaje de la herramienta | TypeScript sobre Node, versión LTS activa | Es el lenguaje en que está escrita, no uno que exija a los repos: solo pide tener Node disponible, y en GitHub Actions ya viene instalado |
| Forma | Un paquete con un comando (CLI) | Corre igual en la máquina del agente y en el CI (P7) |
| Distribución | Se instala una vez en la máquina y se usa desde cualquier repo, sin ser dependencia de ninguno; en el CI se ejecuta fijada por identificador de commit, porque una etiqueta se puede mover a otro código, y `check` avisa, sin bloquear, cuando la versión instalada es otra | Funciona igual en un repo de TypeScript, de C# o de cualquier otro lenguaje, tenga o no gestor de paquetes de Node; cada repo decide cuándo actualizar |
| Configuración | Un archivo JSON por repo, validado con un esquema | Un error de configuración se detecta al arrancar, no a mitad de una corrida |
| Diff y riesgo | Git directo, más el grafo de imports del adaptador | Determinista y sin modelo (P1) |
| Controles | Cada uno es un módulo que recibe el contexto del cambio y devuelve hallazgos | Agregar o quitar un control no toca al resto |
| Herramientas externas | Las que el repo ya usa para lint, tipos, tests y build; un escáner de secretos, uno de vulnerabilidades y uno de mutación ya existentes | La puerta orquesta (P9); no reimplementa lo que ya existe |
| Salida | JSON para el agente y un resumen legible para el PR | Misma información, dos lectores (P6) |
| Revisor | Un comando configurable que recibe la tarea y el diff y devuelve hallazgos en JSON | Se cambia de proveedor editando una línea |
| CI | Un workflow reutilizable de GitHub Actions que cada repo llama por versión | Una sola definición para todos los repos |
| Veredicto en el PR | Un control de estado obligatorio y un comentario que se actualiza | La rama protegida impide fusionar sin él |
| Fusión sin persona | La herramienta fusiona de a un PR por repo y vuelve a verificar contra la base actualizada. No depende de la cola de fusión de GitHub. | No hace falta un bot propio con permisos amplios |
| Registro | Un archivo JSON por cambio, en una rama aparte del mismo repo que solo el CI puede escribir | Sin base de datos, versionado y auditable |
| Aviso a la persona | Comentario en el PR con el resumen, más la notificación de GitHub | Sin infraestructura nueva; el canal se puede cambiar después |

La puerta no guarda estado fuera de Git y de GitHub. Eso la hace fácil de instalar, de auditar y de adoptar por otros: la herramienta es pública desde el primer día, con licencia MIT.

### Qué le exige a un repo

La herramienta es una sola para todos los repos y le pide a cada uno cuatro cosas, ninguna atada a un lenguaje o framework:

- Que use Git.
- Que tenga Node disponible para ejecutarla, en la máquina del agente y en el CI.
- Que declare qué comando corre su lint, sus tests y su build. Con eso alcanza para el adaptador genérico.
- Que esté alojado en GitHub. Esta es la única atadura real, y queda aislada en un módulo: otro alojamiento sería otro módulo, sin tocar el núcleo.

Un adaptador de lenguaje y un perfil de framework son mejoras opcionales sobre esa base: agregan reglas de lint propias, tests afectados, radio de impacto y rutas de riesgo típicas. Un repo sin adaptador propio igual recibe riesgo, controles de diff, secretos, veredicto y escalamiento.

## Módulos

La herramienta se divide en trece módulos chicos, cada uno con una sola responsabilidad; ocho corresponden a las piezas A1 a A8 del diseño de referencia.

| Módulo | Pieza | Recibe | Entrega |
| --- | --- | --- | --- |
| Configuración | A1 | El archivo de configuración, leído de la rama base | Configuración validada, o un error claro |
| Git | | Rama base y cambio | El diff: archivos, líneas, tests tocados, dependencias cambiadas |
| Riesgo | A2 | Diff, rutas de riesgo y grafo de imports | Nivel 0 a 3 y la señal que lo determinó |
| Controles | A3 | Contexto del cambio y nivel | Hallazgos, todos con la misma forma |
| Adaptadores | | Configuración | Comandos del lenguaje, reglas de lint, grafo de imports |
| Perfiles | | Carpeta del repo | Rutas de riesgo típicas y patrones propios del framework |
| Revisor | A4 | Tarea, diff y reglas del revisor | Hallazgos y lista de archivos que leyó |
| Decisor | A5 | Nivel, hallazgos, intentos usados y escalón del repo | Veredicto |
| Escalamiento | A6 | Veredicto «escalar» y evidencia | Resumen para la persona |
| Registro | A7 | Todo lo anterior | Una entrada por cambio, y las métricas M3 a M7 |
| Banco | A8 | Casos malos y buenos | M1 y M2 |
| GitHub | | Veredicto | Estado del PR, comentario, fusión de a un PR; lectura de la protección para `doctor` |
| CLI | | Lo que escribe la persona, el agente o el CI | La ejecución del comando pedido |

Reglas de construcción:

- El decisor es una función pura: mismos datos de entrada, mismo veredicto. Es lo más fácil de probar y lo que más importa que no falle.
- Riesgo, controles y decisor no conocen GitHub ni ningún lenguaje. Lo específico entra solo por adaptadores, perfiles y el módulo de GitHub.
- Cada control vive en su propio archivo y tiene sus propios tests, con un caso que debe frenar y uno que debe dejar pasar.
- La puerta se aplica a su propio repo desde el primer día.

Dos reglas de seguridad más: la puerta falla cerrada (un error propio bloquea, nunca deja pasar), y en el CI el código de un PR nunca corre en el mismo trabajo que una credencial.

## Flujo de un cambio

![Todo cambio termina en uno de tres veredictos](img/change-flow.svg)

Un cambio que no pasa los controles vuelve al agente mientras queden intentos; si se agotan, o si el cambio requiere a una persona, escala con un resumen; el resto se fusiona. El orden exacto de evaluación está en la tabla de decisión del diseño de referencia, que también contempla los escalamientos inmediatos por ambigüedad o salida de alcance.

## Quién la usa y dónde

La usan tres actores en tres lugares, y la persona responsable es la que menos la toca: instala, define tareas y decide cuando la puerta escala.

| Quién | Dónde | Cuándo | Qué hace |
| --- | --- | --- | --- |
| La persona responsable | Su máquina | Una vez por repo | Corre `init`, completa las rutas de riesgo y corre `doctor` |
| La persona responsable | Donde ya escribe sus tareas | Por tarea | Define la tarea con criterios de aceptación comprobables |
| La persona responsable | El PR en GitHub | Cuando la puerta escala | Lee el resumen y aprueba, pide cambios o rechaza |
| La persona responsable | Su máquina | Una vez por semana | Corre `audit` y revisa la muestra de cambios fusionados sin persona |
| Agente | Su entorno de trabajo | Mientras implementa | Corre `check`, lee los hallazgos en JSON y corrige |
| Agente | Su entorno de trabajo | Al terminar | Abre el PR; una persona lo revisa y lo fusiona a mano |
| GitHub Actions | El CI | En cada PR y en cada push al PR | Corre `gate`: nivel, controles, revisor y veredicto |
| GitHub Actions | El CI | Al fusionar y cada noche | Corre la suite completa, el escaneo del repo entero y `bench` |

El agente sabe que debe correr `check` porque `init` deja esa regla en `AGENTS.md`. Aunque la ignore, `gate` vuelve a ejecutar todo en el CI: la regla ahorra vueltas, no es lo que da seguridad.

### Qué ve cada uno

- **El agente** recibe una lista de hallazgos, cada uno con archivo, línea, regla, arreglo y, si existe, el parche.
- **La persona responsable** ve en el PR un comentario único que se actualiza: nivel y motivo, controles en verde y en rojo, veredicto y, si escala, el resumen con la recomendación.
- **GitHub** ve un control de estado: mientras no esté en verde, la rama protegida no deja fusionar.

## Instalación en un repo

Instalarla lleva siete pasos, y solo dos piden criterio de la persona responsable: declarar las rutas de riesgo y confirmar los casos del banco.

1. **Elegir la versión de la puerta**. No hace falta que el repo tenga un gestor de paquetes de Node: la herramienta ya está instalada en la máquina.
2. **Correr `init`.** Detecta el lenguaje y los frameworks, propone la configuración e instala el workflow, el bloque de `AGENTS.md`, la plantilla de PR y el archivo de reglas del revisor.
3. **Declarar las rutas de riesgo.** `init` propone las típicas de cada perfil; la persona responsable agrega las propias del negocio, como dinero y permisos.
4. **Configurar GitHub.** Proteger la rama principal, marcar el veredicto como control obligatorio, definir responsables para las rutas de nivel 3, mantener la fusión automática de GitHub apagada y cargar la credencial del revisor. Con una sola cuenta, GitHub no puede exigir aprobación; la persona revisa y fusiona a mano.
5. **Correr `doctor`.** Confirma que los cuatro puntos anteriores quedaron bien; lo que falte lo lista con su arreglo.
6. **Armar el banco de pruebas.** La puerta propone casos a partir de los commits de corrección del historial; la persona responsable confirma cuáles valen.
7. **Abrir un PR de prueba con un defecto a propósito**, para ver a la puerta frenarlo.

Comandos, con el nombre `kletus`:

```text
kletus init
kletus doctor
kletus bench
```

El repo queda en el escalón E0: la puerta verifica y opina, pero nada se fusiona sin persona hasta que los números lo habiliten.

## Tres casos de un día normal

Los tres casos son ilustrativos y suponen un repo en modo «bloquea» y en el escalón E2, que fusiona sin persona los niveles 0 y 1.

### Caso 1. Se fusiona solo

La tarea pide cambiar el estilo de un botón en el panel de administración.

1. El agente edita un componente y corre `check`: pasa.
2. Abre el PR. `gate` calcula nivel 1: código fuera de toda ruta de riesgo.
3. Corren los controles de verificación parcial. El revisor no informa nada.
4. Veredicto: fusionar. GitHub lo fusiona.

La persona no interviene. El cambio puede aparecer después en la muestra de `audit`.

### Caso 2. Vuelve al agente y después pide aprobación

La tarea pide un endpoint nuevo en un módulo de la API.

1. El agente implementa y abre el PR. `gate` calcula nivel 2: ruta declarada de nivel 2.
2. C12 bloquea: hay código nuevo sin tests. Veredicto: devolver al agente, con el hallazgo.
3. El agente agrega los tests y actualiza el PR. Todos los controles pasan.
4. El nivel 2 supera el escalón E2. Veredicto: escalar, para aprobación.

La persona recibe el resumen, con la recomendación de aprobar, y decide en un minuto.

### Caso 3. Llega a la persona con revisión reforzada

La tarea cambia el cálculo de cobros en el módulo de pagos.

1. `gate` calcula nivel 3: ruta declarada de nivel 3.
2. Corren los veinticinco controles, incluidas la suite completa, la mutación sobre el diff y la prueba de abuso.
3. Revisan dos modelos. Uno objeta un caso borde; el cambio vuelve al agente, que lo corrige.
4. Con todo en verde, el veredicto es escalar: el nivel 3 siempre requiere aprobación.

La persona recibe el resumen ordenado de lo más riesgoso a lo trivial, revisa a fondo y lo ve funcionando antes de aprobar.

## Dónde vive cada cosa

Todo queda en cinco lugares, y el agente solo puede escribir en uno: el código del repo, fuera de las rutas protegidas.

| Lugar | Qué hay | Quién lo modifica |
| --- | --- | --- |
| Repo de la herramienta | Código del núcleo, adaptadores, perfiles, workflow reutilizable, plantillas y casos sintéticos del banco | El dueño del repo, con la puerta aplicada a sí misma |
| Cada repo que la usa, rutas protegidas | Configuración, workflow de una línea, bloque de `AGENTS.md`, reglas del revisor y casos del banco sacados de su historial | El dueño del repo; un cambio del agente ahí es nivel 3 |
| Cada repo que la usa, resto | Código y tests del proyecto | El agente y la persona responsable |
| Rama de registro de cada repo | Una entrada JSON por cambio | Solo el CI |
| Configuración de GitHub | Protección de rama, control obligatorio, responsables por carpeta y credenciales; la fusión automática queda apagada | La persona responsable |

En la máquina del agente no queda ningún estado: `check` lee el repo, informa y termina.

## Estructura del repo de la herramienta

Las carpetas siguen las tres capas: lo que está en `nucleo` no importa nada de `adaptadores`, `perfiles` ni `github`.

```text
kletus/
  src/
    cli/              init, check, gate, risk, bench, doctor, audit
    nucleo/
      config/         lectura y validación (A1)
      git/            diff, rama base, archivos tocados
      riesgo/         señales y nivel (A2)
      controles/      un archivo por control (A3)
      revisor/        invocación y validación de la respuesta (A4)
      decisor/        tabla de decisión (A5)
      escalamiento/   resumen para la persona (A6)
      registro/       entradas y métricas (A7)
      banco/          casos, corrida y cálculo de M1 y M2 (A8)
    adaptadores/
      typescript/     comandos, grafo de imports, reglas de lint
      csharp/
      generico/
    perfiles/
      nestjs/  react/  prisma/  aspnet-core/  ef-core/
    github/           estado del PR, comentario, fusión de a un PR, doctor
  plantillas/         configuración, bloque de AGENTS.md, plantilla de PR, reglas del revisor
  banco/              casos sintéticos
  docs/
    contrato-adaptador.md
  .github/workflows/
    kletus.yml       workflow reutilizable que llaman los repos
    propia.yml        la puerta aplicada a su propio repo
```

Los nombres reales de carpetas están en inglés: src/core, src/adapters, src/profiles, src/github y src/cli.ts.

Un control de lint que impida importar desde `nucleo` hacia las otras carpetas mantiene la separación sin depender de la disciplina de nadie.

## Primera versión usable

La primera versión es la fase 1 del diseño de referencia: verifica y bloquea, pero todavía no decide sola ni fusiona.

| Entra | Queda para después |
| --- | --- |
| Comandos `init`, `check`, `gate` y `risk` | `bench`, `doctor` y `audit` |
| Configuración validada, leída de la rama base | Escalones de confianza |
| Nivel de riesgo por rutas declaradas | Radio de impacto por grafo de imports |
| Controles C01 a C10 y C13 a C15 | Revisor, mutación, seguridad estática, evidencia en navegador |
| Adaptador genérico y adaptador de TypeScript, con perfiles de NestJS, React y Prisma | Adaptador de C# y demás perfiles |
| Hallazgos en JSON y comentario en el PR | Resumen de escalamiento con recomendación |
| Workflow reutilizable y control de estado obligatorio | Fusión sin persona y registro completo |
| Autoprotección: todo cambio a la puerta es nivel 3 | |

Con esto, en el repo piloto cada PR muestra su nivel de riesgo y un resultado de pasa o no pasa, y el agente se corrige solo con los hallazgos. La fusión sigue en manos de la persona responsable.

Las versiones siguientes son las fases 2, 3 y 4 del diseño de referencia, cada una con su criterio de terminado: medición, autonomía, y profundidad con C#.

### Cómo se prueba la propia herramienta

- Cada control tiene un caso que debe frenar y uno que debe dejar pasar.
- El decisor se prueba con todas las filas de la tabla de decisión.
- Un repo de ejemplo mínimo, dentro del repo de la herramienta, sirve para probar `init` y `gate` de punta a punta.
- La puerta corre sobre sus propios PRs.

Prueba de neutralidad: además del repo de ejemplo en TypeScript, hay uno mínimo en otro lenguaje que usa solo el adaptador genérico. Si ese repo no pasa `init` y `gate` sin tocar el núcleo, el núcleo no es neutral y se corrige antes de seguir.

## Decisiones

Las decisiones de construcción ya están tomadas. Las que afectan a este documento: la herramienta se llama Kletus y su comando es kletus; el agente abre cada PR y una persona lo revisa y lo fusiona a mano; la fusión automática de GitHub queda apagada.

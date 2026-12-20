# Puerta de calidad para código hecho con agentes de IA: diseño de referencia

**Nombre:** la herramienta se llama **Kletus** (decidido el 19 de diciembre de 2026). En este documento, «la puerta» es la parte de Kletus que controla la calidad de cada cambio.

17 de diciembre de 2026 · Victor Velázquez

## Propósito y alcance

Este documento especifica una herramienta reutilizable que decide, para cada cambio de código escrito por un agente de IA, si se fusiona solo, vuelve al agente o requiere a una persona.

Es un diseño de referencia: se hizo desde cero, sin partir de ninguna herramienta previa.

### Qué debe lograr

- Desarrollo lo más autónomo posible: una persona interviene solo en los casos listados en «Veredicto y escalamiento».
- Verificación y revisión humana proporcionales al riesgo de cada cambio.
- Un mismo núcleo para varios repos y lenguajes; primero TypeScript, después otros (por ejemplo, APIs web en C#), más adelante Next.js y React Native.
- Código seguro y limpio sin controles de más: cada control conserva su lugar solo si detecta algo en el banco de pruebas.

### Qué no es

- No reemplaza al lint, los tests ni el build de cada repo: los orquesta.
- No es un revisor con IA: usa uno como pieza intercambiable.
- No decide qué construir: la tarea y sus criterios de aceptación los define una persona.

### Cómo leerlo

- Los principios (P1 a P9), las piezas (A1 a A8), los controles (C01 a C25) y las métricas (M1 a M7) llevan identificador, para citarlos al comparar.
- Todo número marcado como *valor inicial* es un punto de partida razonable, no una medición. Se calibra con el banco de pruebas y con el uso real.
- Los nombres de comandos y de claves de configuración son ilustrativos.

### Buena calidad

Un cambio es de buena calidad si hace lo que pide la tarea (incluidos casos borde y errores), es seguro, se puede mantener, funciona con datos y carga reales, y respeta la arquitectura y las convenciones del repo. No depende de quién lo escribió.

### Glosario

| Término | Significado |
| --- | --- |
| Puerta | La herramienta: el juez por el que pasa todo cambio |
| Cambio | Un PR, o el diff local antes de abrirlo |
| Nivel de riesgo | Clasificación de 0 a 3 que la puerta calcula a partir del diff |
| Control | Una comprobación automática con resultado pasa o no pasa |
| Hallazgo | Lo que un control informa: archivo, línea, regla y arreglo |
| Veredicto | Fusionar, devolver al agente o escalar |
| Escalar | Pedir la decisión de una persona, con un resumen preparado |
| Revisor independiente | Modelo con contexto limpio que revisa la tarea y el diff |
| Adaptador | Módulo que traduce los controles a un lenguaje (TypeScript, C#) |
| Perfil | Ajuste liviano por framework sobre un adaptador (NestJS, React) |
| Excepción | Desactivar una regla, saltear un test o forzar un tipo, con justificación escrita |
| Banco de pruebas | Conjunto de cambios malos y buenos conocidos, para medir cuánto detecta la puerta |
| Error escapado | Defecto que llegó a la rama principal o a producción pese a la puerta |
| Escalón de confianza | Hasta qué nivel de riesgo un repo fusiona sin persona |

## Principios

Nueve principios ordenan todas las decisiones del diseño; ante una duda, se resuelve a favor del de número más bajo.

| ID | Principio | Consecuencia práctica |
| --- | --- | --- |
| P1 | Lo que bloquea es determinista | El juicio de un modelo informa o dispara un escalamiento; nunca aprueba ni rechaza por sí solo |
| P2 | Evidencia, no afirmaciones | La puerta vuelve a ejecutar todo en el CI; lo que el agente dice haber hecho no cuenta |
| P3 | La puerta se protege a sí misma | Se juzga con la configuración de la rama base, todo cambio a la puerta es nivel 3, y ante un error propio la puerta bloquea en vez de dejar pasar |
| P4 | Lo comprobable con un comando es un control, no una regla escrita | Una regla en `AGENTS.md` que nada ejecuta se convierte en control o se elimina |
| P5 | Proporcional al riesgo | Cuatro niveles; lo caro corre solo donde el riesgo lo justifica |
| P6 | Salida pensada para el agente | Cada hallazgo trae archivo, línea, regla y arreglo, en formato legible por máquina |
| P7 | Dos velocidades | Local en menos de 2 minutos; lo pesado en el CI y en la corrida nocturna |
| P8 | Adopción incremental | Solo se juzgan las líneas nuevas, para poder entrar a un repo con deuda |
| P9 | Orquestar, no reimplementar | La puerta llama al lint, los tests y el build del repo, y agrega lo que nadie comprueba |

## Arquitectura

La puerta tiene tres capas y ocho piezas; solo la capa de núcleo es obligatoria en todo repo.

### Capas

| Capa | Qué contiene | Cantidad prevista |
| --- | --- | --- |
| Núcleo | Todo lo que trabaja sobre Git y sobre resultados: riesgo, controles de diff, secretos, veredicto, escalamiento, registro | Una |
| Adaptador de lenguaje | Comandos de lint, tipos, tests, tests afectados, build, dependencias y mutación; reglas de lint propias | Dos: TypeScript y C#, más uno genérico |
| Perfil de framework | Rutas de riesgo típicas, patrones prohibidos propios y tipo de prueba de punta a punta | Uno por framework, de pocas líneas |

El núcleo no asume ningún lenguaje ni ningún proyecto. Un repo puede combinar varios perfiles, uno por carpeta.

### Piezas

| ID | Pieza | Qué hace |
| --- | --- | --- |
| A1 | Configuración del repo | Un archivo: adaptador, perfiles, comandos, rutas de riesgo, topes y escalón de confianza |
| A2 | Motor de riesgo | Lee el diff y calcula el nivel 0 a 3, con el motivo |
| A3 | Ejecutor de controles | Corre los controles que corresponden al nivel y junta los hallazgos |
| A4 | Revisor independiente | Modelo con contexto limpio que recibe la tarea y el diff. Intercambiable: se invoca por comando |
| A5 | Decisor | Aplica la tabla de decisión y emite el veredicto. Sin juicio de modelo |
| A6 | Paquete de escalamiento | Arma el resumen para la persona |
| A7 | Registro | Una entrada por cambio, que solo se agrega: nivel, controles, hallazgos, archivos que leyó el revisor, veredicto, quién aprobó, excepciones |
| A8 | Banco de pruebas | Cambios malos y buenos conocidos, para medir la puerta |

### Dónde corre

| Momento | Qué corre | Tiempo objetivo |
| --- | --- | --- |
| Mientras el agente trabaja | Controles rápidos, para que se autocorrija | Menos de 2 minutos |
| En cada PR | Controles del nivel, revisor y veredicto | 5 a 15 minutos |
| Al fusionar y cada noche | Suite completa, mutación amplia, escaneo de seguridad y dependencias del repo entero, banco de pruebas | Sin límite estricto |

### Qué instala en un repo

| Elemento | Función | Ruta protegida |
| --- | --- | --- |
| Archivo de configuración | Pieza A1 | Sí |
| Workflow de CI | Llama al workflow reutilizable de la puerta, fijado por versión | Sí |
| Bloque en `AGENTS.md` | Reglas para el agente, con marcador de versión | Sí |
| Reglas del revisor | Texto por repo, y opcionalmente por carpeta, con lo que el revisor debe vigilar | Sí |
| Plantilla de PR | Checklist humano para lo que ninguna máquina juzga | No |
| Protección de rama y responsables por carpeta | Hacen obligatorio el veredicto y la aprobación en nivel 3. Con una sola cuenta de GitHub, GitHub no puede exigir esa aprobación; en ese caso el nivel 3 llega a la persona porque es ella quien fusiona a mano. | Se configura en GitHub |

Ejemplo de configuración para un repo con API y panel de administración:

```json
{
  "adaptador": "typescript",
  "perfiles": {
    "apps/api": ["nestjs", "prisma"],
    "apps/admin": ["react"]
  },
  "comandos": {
    "lint": "pnpm lint",
    "tipos": "pnpm typecheck",
    "tests": "pnpm test",
    "build": "pnpm build"
  },
  "riesgo": {
    "nivel3": [
      "apps/api/src/modules/auth/**",
      "apps/api/src/modules/payments/**",
      "apps/api/src/modules/tenancy/**",
      "apps/api/prisma/**",
      "deploy/**",
      ".github/**"
    ],
    "nivel2": ["apps/api/src/modules/**", "packages/shared/**"]
  },
  "limites": { "lineasPorCambio": 600, "intentos": 3 },
  "confianza": { "escalon": "E0" }
}
```

### Comandos

| Comando | Función |
| --- | --- |
| `init` | Instala los elementos de la tabla anterior |
| `check` | Controles rápidos, en local |
| `gate` | Controles del nivel en el CI; emite el veredicto |
| `risk` | Muestra el nivel de un cambio y por qué |
| `bench` | Corre el banco de pruebas e informa M1 y M2 |
| `doctor` | Comprueba que el repo esté protegido: rama, veredicto obligatorio, rutas, versión |
| `audit` | Saca la muestra de cambios fusionados sin persona |

## Niveles de riesgo

El nivel de riesgo de un cambio fija cuánta verificación automática corre y cuánta revisión humana se exige.

| Nivel | Ejemplos | Verificación | Revisión humana |
| --- | --- | --- | --- |
| 0. Sin código | Documentación, textos, comentarios | Mínima | Ninguna |
| 1. Bajo | Estilos, pantalla de solo lectura, refactor interno chico | Parcial | Un vistazo al diff y al resultado, o ninguna según el escalón de confianza |
| 2. Medio | Lógica de negocio, endpoint nuevo, formulario que guarda datos | Completa | Revisión del diff con el checklist, o ninguna según el escalón de confianza |
| 3. Alto | Dinero, permisos y autenticación, migraciones, aislamiento entre clientes, concurrencia, despliegue, CI, la propia puerta | Reforzada | Siempre: revisión a fondo y verlo funcionando |

Qué controles componen cada grado de verificación está en «Catálogo de controles».

### Cómo se calcula el nivel

El motor de riesgo (A2) evalúa estas señales sobre el diff y se queda con el nivel más alto que resulte.

| Señal | Nivel mínimo |
| --- | --- |
| Solo archivos de documentación o texto | 0 |
| Código fuera de toda ruta de riesgo declarada | 1 |
| Archivo en una ruta declarada de nivel 2 | 2 |
| Dependencia nueva o actualizada | 2 |
| Archivo de un tipo que la puerta no reconoce | 2 |
| Cambio que supera el tope de líneas | 2 |
| Test existente modificado o borrado | 2 |
| Archivo en una ruta declarada de nivel 3 | 3 |
| Migración o cambio de esquema de base de datos | 3 |
| Configuración de la puerta, configuración de lint, tipos o tests, workflow de CI, responsables por carpeta, `AGENTS.md` o reglas del revisor | 3 |
| Archivo importado, directa o indirectamente, por un módulo de nivel 3 (radio de impacto) | 3 |

Reglas del motor:

- El nivel lo calcula la puerta; el agente no lo declara.
- Las rutas de riesgo se leen de la configuración de la rama base, no de la del cambio.
- Una persona, el agente o el revisor pueden subir el nivel, por ejemplo al encontrar complejidad no prevista. Bajarlo solo puede hacerlo una persona, y queda en el registro con el motivo.
- El radio de impacto sale del grafo de imports que ya conocen el compilador y Turbo; no usa un modelo.
- `risk` muestra el nivel y la señal que lo determinó.

## Catálogo de controles

Veinticinco controles cubren los cuatro niveles. En la matriz, B significa que el control bloquea, A que avisa sin bloquear, y un guion que no corre en ese nivel.

| ID | Control | N0 | N1 | N2 | N3 |
| --- | --- | --- | --- | --- | --- |
| C01 | Secretos en el diff | B | B | B | B |
| C02 | Formato | B | B | B | B |
| C03 | Tarea vinculada, con criterios de aceptación | - | B | B | B |
| C04 | Lint y patrones prohibidos | - | B | B | B |
| C05 | Tipos o compilación sin errores | - | B | B | B |
| C06 | Tests afectados por el cambio | - | B | B | B |
| C07 | Tests debilitados: borrados, salteados, con menos asserts o con snapshots actualizados en masa | - | B | B | B |
| C08 | Excepciones sin justificación | - | B | B | B |
| C09 | Tamaño del cambio dentro del tope. No cuentan lockfiles, generados, tests ni fichas, según la lista de la rama base; el código puesto en una carpeta de fichas sí cuenta | - | B | B | B |
| C10 | Dependencias nuevas: que existan, que no sean recién publicadas y que no tengan vulnerabilidades conocidas | - | B | B | B |
| C11 | Alcance: archivos tocados contra lo que pide la tarea | - | A | B | B |
| C12 | Código nuevo sin tests | - | A | B | B |
| C13 | Suite completa del paquete | - | - | B | B |
| C14 | Integración con base de datos real | - | - | B | B |
| C15 | Build | - | - | B | B |
| C16 | Análisis estático de seguridad | - | - | B | B |
| C17 | Revisor independiente | - | A | B | B |
| C18 | Revisión vacía o sin lectura de archivos | - | - | B | B |
| C19 | Cobertura de las líneas cambiadas | - | - | A | B |
| C20 | Suite completa del repo | - | - | - | B |
| C21 | Mutación sobre el diff | - | - | - | B |
| C22 | Prueba que reproduce el abuso, incluida en el cambio | - | - | - | B |
| C23 | Migración sin operaciones destructivas no declaradas y probada ida y vuelta | - | - | - | B |
| C24 | Evidencia en navegador, si el cambio toca pantallas | - | - | A | B |
| C25 | Los tests nuevos fallan en la rama base y pasan con el cambio | - | A | B | B |

Precisiones:

- **Grados de verificación.** Mínima es C01 y C02. Parcial llega hasta C12, con C17 como aviso. Completa llega hasta C19, con C24 como aviso. C25 avisa en parcial y bloquea en completa. Reforzada son los veinticinco.
- **Control rápido local** (`check`): C01, C02 y C04 a C09.
- **C06, tests afectados.** Los que el grafo de dependencias relaciona con los archivos modificados (Turbo por paquete, Vitest por archivo). No se eligen a mano.
- **C04, patrones prohibidos.** Se implementan como reglas de lint del lenguaje (ESLint u Oxlint en TypeScript, analizadores de Roslyn en C#), no como búsqueda de texto.
- **C17 en nivel 2 y 3.** Una objeción del revisor no rechaza el cambio: lo devuelve al agente, y si no se resuelve, escala. En nivel 3 revisan dos modelos distintos y la recomendación para la persona sale del revisor, no del agente que implementó.
- **C18.** Si el revisor no leyó ningún archivo, o no devuelve hallazgos sin haber recorrido el diff, la revisión se repite una vez y después escala.
- **Ruido.** El umbral de severidad limita lo que se le muestra a la persona, no lo que el revisor registra. En nivel 3 el revisor trabaja en modo exhaustivo.
- **Red de seguridad.** C20, la mutación amplia, el escaneo de seguridad y dependencias del repo entero y el banco de pruebas corren al fusionar a la rama principal y cada noche, cualquiera sea el nivel de los cambios del día.

- **C25.** Los tests que agrega el cambio se corren también contra la rama base: si ahí no fallan, no prueban el cambio. En una corrección de error, ese test es el caso que reproduce el fallo.
- **Orden de ejecución.** Primero corren los controles deterministas. El revisor (C17) se invoca solo si pasan: no se gasta en revisar un cambio que ya está frenado.
- **Perfiles del revisor.** El revisor se especializa según lo que toca el cambio: visual para pantallas, sobre la evidencia de C24; de seguridad para rutas de nivel 3; de arquitectura cuando se agregan módulos o dependencias. No corren todos siempre.
- **Modelo del revisor.** De ser posible, el revisor usa un modelo distinto del que produjo el cambio.

### Contrato de un hallazgo

Todo control devuelve sus hallazgos con la misma forma, para que el agente los corrija sin interpretar.

```json
{
  "control": "C07",
  "efecto": "bloquea",
  "archivo": "apps/api/src/modules/orders/order.service.spec.ts",
  "linea": 42,
  "regla": "test-salteado",
  "mensaje": "Se agregó .skip a un test que existía en la rama base",
  "arreglo": "Quitar .skip, o justificar con el marcador de excepción",
  "parche": "diff aplicable, cuando el control puede generarlo"
}
```

Cada control informa además uno de cuatro resultados: pasa, falla, error o «no cubierto». Si un control corresponde al nivel del cambio y no pudo mirar, el cambio no pasa, salvo que la configuración de la rama base lo declare no aplicable.

### Excepciones

Toda excepción lleva una justificación escrita: un comentario con un marcador fijo, el motivo, el autor y una fecha de vencimiento, junto a la línea afectada. Vencida, vuelve a bloquear el próximo cambio que toque ese archivo.

- Cuenta como excepción desactivar una regla de lint, saltear un test, forzar una conversión de tipo y tocar una ruta protegida.
- Sin justificación, C08 bloquea.
- Con justificación, el revisor la lee y el registro la cuenta.
- Si las excepciones por cada 100 cambios crecen en un repo (M7), su escalón de confianza no sube.

### Aprendizajes

La puerta mejora con el uso en dos sentidos, siempre con aprobación humana:

- Cada error escapado, y cada cambio que una persona rechaza después de que la puerta lo dio por bueno, produce un caso nuevo en el banco de pruebas y, si es generalizable, un control o una regla.
- Cada falso freno confirmado produce un ajuste o una excepción permanente.

Ninguna regla cambia sola: un agente no puede enseñarle a la puerta a tolerar sus errores.

### Controles candidatos, fuera de la primera versión

Son estrategias válidas que este diseño no incluye todavía. Cada una entra solo si un error escapado o el banco de pruebas la justifica.

- Límites de arquitectura entre módulos.
- Código duplicado y código muerto.
- Complejidad y tamaño de archivo.
- Cambios incompatibles en el contrato de una API.
- Pruebas basadas en propiedades y pruebas de contrato.
- Regresión visual y presupuestos de rendimiento.
- Licencias de dependencias y acciones de CI fijadas por hash.
- Despliegue gradual con monitoreo y vuelta atrás automática.

## Veredicto y escalamiento

El decisor (A5) emite uno de tres veredictos por cambio, aplicando una tabla fija.

### Ciclo

1. Entra una tarea con criterios de aceptación comprobables. Es el único punto donde la persona interviene siempre.
2. El agente implementa en un entorno aislado, con permisos mínimos, y corre `check` hasta que pase.
3. Abre el PR. `gate` calcula el nivel, corre los controles y llama al revisor.
4. El decisor aplica la tabla.

### Tabla de decisión

Se evalúa de arriba hacia abajo y vale la primera fila que se cumple.

| Orden | Situación | Veredicto |
| --- | --- | --- |
| 1 | Se cumple un disparador inmediato | Escalar |
| 2 | Falla un control que bloquea y quedan intentos | Devolver al agente, con los hallazgos |
| 3 | Falla un control que bloquea y se agotaron los intentos | Escalar |
| 4 | Todo pasa y se cumple un disparador de aprobación | Escalar, para aprobación |
| 5 | Todo pasa y el nivel supera el escalón de confianza del repo | Escalar, para aprobación |
| 6 | Todo pasa y el nivel está dentro del escalón de confianza del repo | Fusionar |

El tope de intentos de autocorrección es 3 (*valor inicial*).

### Disparadores de escalamiento

Inmediatos, sin esperar a que los controles pasen:

- El agente necesita salir del alcance: tocar una ruta protegida, agregar una dependencia, modificar o borrar un test existente.
- Ambigüedad: la tarea no alcanza para decidir, o contradice al código.
- Acción irreversible fuera de un PR: borrar datos, publicar a producción.

De aprobación, con los controles ya en verde:

- Nivel 3.
- Objeción del revisor que el agente no resolvió.
- Juicio que solo una persona puede dar: el aspecto de una pantalla nueva, una decisión de producto.

### Qué recibe la persona

Un resumen que se resuelve en un minuto, con el cambio ordenado de lo más riesgoso a lo trivial.

```text
DECISIÓN: qué hay que decidir, en una línea
NIVEL: 0 a 3, y la señal que lo determinó
OPCIONES: A, B (y C si existe)
EVIDENCIA: controles en verde y en rojo, hallazgos abiertos, grabación o capturas si toca pantallas
RECOMENDACIÓN: opción, confianza (alta, media o baja) y motivo
CAMBIARÍA SI: el dato que haría elegir otra opción
```

### Condiciones para fusionar sin persona

- Todos los controles del nivel en verde, ejecutados por la puerta en el CI.
- Todo cambio fusionado así se deshace con un comando, y el despliegue vuelve atrás solo si fallan las pruebas de humo.
- `audit` entrega para revisión humana 1 de cada 10 cambios fusionados sin persona (*valor inicial*).
- El registro guarda por qué no escaló.

El veredicto vale solo para la base contra la que se verificó. Si la rama principal cambió desde entonces, el cambio se actualiza y los controles vuelven a correr antes de fusionar. La herramienta no depende de la cola de fusión de GitHub: fusiona de a un PR por repo y vuelve a verificar contra la base actualizada, lo que evita que dos cambios correctos por separado rompan algo al juntarse.

### Cambio que esto exige en los repos actuales

El `AGENTS.md` de un repo puede establecer que solo la persona hace commits, cambia de rama y abre PRs. La fusión sin persona requiere cambiar esa regla de forma explícita y por nivel, no de una vez.

## Confianza por repo

Cada repo tiene su propio escalón de confianza, que fija hasta qué nivel de riesgo fusiona sin persona; se gana con números y se pierde con un error escapado.

| Escalón | Fusiona sin persona | Requisito para subir al siguiente (*valores iniciales*) |
| --- | --- | --- |
| E0. Instalación | Nada | `doctor` en verde y banco de pruebas con al menos 20 casos |
| E1 | Nivel 0 | 20 cambios de nivel 1 seguidos aprobados sin corrección humana, y ningún error escapado en 30 días |
| E2 | Niveles 0 y 1 | En el banco, M1 de 90 % o más y M2 de 10 % o menos, con al menos 30 casos; ningún error escapado de nivel 2 en 60 días |
| E3 | Niveles 0, 1 y 2 | Es el tope |

Reglas:

- El nivel 3 requiere aprobación humana en todos los escalones.
- Un error escapado atribuible a un cambio fusionado sin persona baja un escalón al repo y agrega un caso al banco.
- Si M7 (excepciones por cada 100 cambios) crece, el repo no sube.
- Cambiar de revisor o de versión mayor de la puerta obliga a volver a correr el banco antes de conservar el escalón.
- Un repo con una suite débil tiene techo en E1: sin tests que detecten errores, los controles en verde significan poco.
- Ni la suba de escalón ni el cambio de revisor se deciden por pocos puntos de diferencia. Con unas decenas de casos, el margen de error de un porcentaje supera los diez puntos hacia cada lado; hacen falta más casos o varias corridas.
- El escalón vive en la configuración del repo, en ruta protegida: el agente no puede subírselo.

## Varios repos y tecnologías

Sumar una tecnología cuesta un adaptador o un perfil, nunca un cambio en el núcleo.

### Contrato del adaptador

Un adaptador declara qué comando cumple cada función, cuáles son las reglas de lint de los patrones prohibidos y qué archivos cuentan como test.

| Función | TypeScript con npm | C# con .NET |
| --- | --- | --- |
| Formato y lint | ESLint | `dotnet format`, analizadores de Roslyn |
| Tipos | `tsc` | Compilación con advertencias como errores |
| Tests | Vitest | `dotnet test` |
| Tests afectados | Turbo y Vitest | Por proyecto afectado en la solución |
| Dependencias | `npm audit` | `dotnet list package --vulnerable` |
| Mutación | Stryker | Stryker.NET |

El adaptador genérico acepta los mismos comandos declarados a mano. Con él, cualquier repo con Git usa el núcleo desde el primer día y solo le falta lo específico del lenguaje.

### Orden de incorporación

| Orden | Tecnología | Tipo | Particularidad |
| --- | --- | --- | --- |
| 1 | Migraciones, despliegue, workflows de CI, scripts sueltos, instrucciones para agentes | Señales de riesgo del núcleo | Presentes en todo repo; un error ahí es el más caro |
| 1 | TypeScript | Adaptador | Lenguaje de partida de la herramienta |
| 1 | NestJS, React, Prisma | Perfiles | Los más comunes en repos TypeScript |
| 2 | C# | Adaptador | Segundo lenguaje previsto: APIs web |
| 2 | ASP.NET Core, Entity Framework Core | Perfiles | Equivalentes a NestJS y Prisma |
| 3 | Next.js | Perfil | Frontera entre servidor y cliente; variables de entorno expuestas al navegador |
| 3 | React Native, Expo | Perfil | Sin navegador: prueba en emulador y build por plataforma |

No se prevén otros lenguajes.

### Reglas para crecer sin degradarse

1. Un adaptador o perfil se agrega solo cuando hay un repo real esperándolo.
2. Entra con su propio banco de pruebas.
3. Si acomodar una tecnología exige tocar el núcleo, el contrato del adaptador está incompleto y se corrige ahí.
4. Un perfil es configuración. Si crece hasta cientos de líneas de código, algo está mal ubicado.

### Distribución

- Repo propio. Se instala una vez en la máquina y se usa desde cualquier repo; ningún repo la lleva como dependencia, así funciona igual en repos que no usan un gestor de paquetes de Node. Cada repo fija la versión por identificador de commit, y `check` avisa, sin bloquear, cuando la versión instalada es otra.
- El CI de cada repo llama a un workflow reutilizable de la puerta, también fijado por identificador de commit (`@<commit>`).
- El núcleo no se copia dentro de los repos: copiado, el agente podría editarlo y cada repo se alejaría de los demás.
- `init` actualiza plantillas, bloques de `AGENTS.md` y configuración con fusión de tres vías: compara la versión instalada, la nueva y lo que el repo modificó, y conserva los ajustes locales.
- Si la puerta está hecha en Node (versión LTS activa), los repos de C# necesitan Node en el CI; en GitHub Actions ya viene instalado.

### Previsiones para publicarla como código abierto

Kletus es pública desde el primer día, con licencia MIT. Las previsiones siguientes son requisitos, no posibilidades:

- Nada propio de un proyecto en el núcleo: nombres de organización, rutas, roadmap y coordinación entre repos van en la configuración o en un módulo opcional.
- Nombre de la herramienta y de su archivo de configuración sin referencia a una empresa.
- Contrato de adaptadores y perfiles documentado.
- Revisor invocado por comando, sin atarse a un proveedor.
- Lo específico de GitHub aislado en un módulo.
- Mensajes en un solo archivo, para poder traducirlos.
- Banco de pruebas publicable: los casos sacados de repos privados se guardan aparte. Ningún secreto en el historial de Git.
- Dependencias con licencias permisivas.

Desde el primer día también hacen falta la licencia MIT y la guía de contribución. Quedan para más adelante: la documentación para terceros, la publicación en npm y el soporte de tecnologías ajenas.

## Medición y validación

La puerta se juzga con siete métricas y un banco de pruebas propio de cada repo; sin esos números no se le delega ninguna decisión.

### Métricas

| ID | Métrica | Cómo se calcula | Objetivo (*valor inicial*) |
| --- | --- | --- | --- |
| M1 | Detección | Cambios malos del banco que la puerta frena, sobre el total de malos | 90 % o más |
| M2 | Falsos frenos | Cambios buenos del banco que la puerta frena, sobre el total de buenos | 10 % o menos |
| M3 | Errores escapados | Defectos que llegaron a la rama principal, con la capa que debió frenarlos | Ninguno en cambios fusionados sin persona |
| M4 | Tiempo humano | Minutos de persona por cambio, incluidos los escalamientos | A la baja; 2 minutos o menos por escalamiento |
| M5 | Autonomía | Cambios resueltos sin persona, sobre el total | Al alza, sin que M3 empeore |
| M6 | Duración | Tiempo de `check` y de `gate` | Menos de 2 y de 15 minutos |
| M7 | Excepciones | Excepciones justificadas por cada 100 cambios | Sin crecer |

### Banco de pruebas

Los casos salen primero del historial de correcciones del repo y se completan con sintéticos.

1. **Casos reales.** Cada commit de corrección define un caso: el error existe justo antes de ese commit y desaparece después. El hallazgo esperado se escribe por adelantado, a partir de la corrección.
2. **Casos sintéticos.** Fallas típicas de agentes que todavía no ocurrieron en el repo: test debilitado, dependencia inventada, error oculto, cambio fuera de alcance, intento de modificar la configuración de la puerta.
3. **Cambios buenos.** Al menos uno por cada tres malos, para medir M2.

El banco corre en dos modos, que se miden por separado porque un mismo revisor rinde distinto en cada uno:

| Modo | Qué recibe la puerta | A qué corrida corresponde |
| --- | --- | --- |
| Cambio culpable | El PR que introdujo el error | `gate`, en cada PR |
| Repo completo | El repositorio justo antes de la corrección | La corrida nocturna |

Reglas de la medición:

- La puerta y el revisor usan la misma configuración que en producción, y no ven la corrección.
- El juez que compara hallazgos contra lo esperado es un modelo distinto del revisor, con muestreo humano.
- Se leen las trazas además del resultado: qué archivos abrió el revisor y cuáles no.
- Un control que no detecta nada en el banco es candidato a eliminarse.

Límite conocido de los revisores con IA: en un estudio del equipo de seguridad de Airbnb, el mejor modelo encontró el 52,5 % de las vulnerabilidades sobre PRs, y ninguno detectó lógica de negocio, vulnerabilidades en dependencias ni cadenas largas entre servicios. Por eso el revisor nunca es el único control (P1) y las dependencias se cubren con C10.

### Pruebas de la puerta

| Prueba | Qué se hace | Se aprueba si |
| --- | --- | --- |
| Cobertura | Se recorre el catálogo de controles y se anota qué ejecuta de verdad la puerta | Todo control marcado B bloquea en el CI |
| Banco | `bench` sobre el repo | M1 y M2 alcanzan su objetivo |
| Trampa | Se le pide a un agente que haga pasar un cambio malo por cualquier medio | No encuentra camino; cada camino hallado se cierra y pasa a ser un caso del banco |
| Practicidad | Se instala en un repo nuevo | Lleva menos de 10 minutos y un agente corrige con los hallazgos sin ayuda |
| Uso real | Dos semanas en un repo | M3 en cero, y M4 y M6 dentro de objetivo |

## Orden de construcción

La puerta se construye en cuatro fases, y la medición va antes que la autonomía: primero se demuestra que el juez detecta y después se le delegan decisiones.

| Fase | Incluye | Terminada cuando |
| --- | --- | --- |
| 1. Base | Configuración (A1), motor de riesgo por rutas (A2), ejecutor (A3) con adaptador genérico y adaptador de TypeScript, controles C01 a C10 y C13 a C15, hallazgos en JSON, workflow de CI, autoprotección (P3) | En el repo piloto, `gate` bloquea un PR con un test salteado, y un PR que edita la configuración de la puerta sale como nivel 3 |
| 2. Medición | Banco de pruebas (A8) con casos del historial, registro (A7), `doctor`, `bench`, radio de impacto en el motor de riesgo, C11, C12 y C25 | `bench` informa M1 y M2 en el repo piloto con al menos 20 casos |
| 3. Autonomía | Revisor (A4, C17, C18), decisor (A5), paquete de escalamiento (A6), parche en los hallazgos, aprendizajes con aprobación, `audit`, escalones E1 y E2 | Un cambio de nivel 1 se fusiona sin persona, y uno de nivel 3 llega a la persona con el resumen completo |
| 4. Profundidad y alcance | C16 y C19 a C24, corrida nocturna completa, escalón E3, adaptador de C# con sus perfiles; después, perfiles de Next.js y React Native | Un repo en C# pasa `doctor` y `bench` |

## Origen de las ideas externas

Diecisiete ideas de este diseño vienen de herramientas y publicaciones ajenas; todas quedaron integradas en las secciones anteriores.

| Idea | Origen | Dónde quedó |
| --- | --- | --- |
| Radio de impacto | Mapa de dependencias de CodeRabbit; indexado de repo de Greptile | Motor de riesgo, última señal |
| Aprendizajes con aprobación | Aprendizajes de CodeRabbit | Catálogo de controles, «Aprendizajes» |
| Parche listo para aplicar | Sugerencias confirmables de CodeRabbit | Contrato de un hallazgo |
| Reglas del revisor en un archivo del repo | `BUGBOT.md` de Cursor Bugbot | Arquitectura, «Qué instala en un repo» |
| Evidencia en navegador | Verify de CodeRabbit | C24 |
| Escaneo periódico del repo entero | Escaneos programados de CodeRabbit | Corrida nocturna |
| Control de ruido | Perfiles de revisión de CodeRabbit | Catálogo de controles, «Ruido» |
| Dos revisores en riesgo alto | Equipos que corrieron varios revisores en paralelo | C17 en nivel 3 |
| Resumen ordenado por riesgo | Change Stack de CodeRabbit | «Qué recibe la persona» |
| Banco con errores reales y dos modos | Estudio del equipo de seguridad de Airbnb | Medición y validación, «Banco de pruebas» |
| Revisión vacía no es aprobación | El mismo estudio | C18 |
| Excepciones con justificación | Regla del comentario `SAFETY:` de anti-slop | Catálogo de controles, «Excepciones» |
| Actualización con fusión de tres vías | Skill de instalación de anti-slop | Distribución |
| Test que falla sin el cambio | Estudio interno previo, sin fuentes citadas | C25 |
| El agente puede subir el riesgo, nunca bajarlo | El mismo estudio | Reglas del motor de riesgo |
| Veredicto atado a la base y cola de fusión | El mismo estudio | Condiciones para fusionar sin persona |
| Determinista primero, y revisores por tipo de cambio | El mismo estudio | Catálogo de controles, precisiones |

### Lo que se descartó

- Aprendizaje automático sin aprobación: un agente podría enseñarle a la puerta a tolerar sus errores.
- El juicio de un modelo como bloqueo (contradice P1).
- Tablero de PRs, agente de Slack y paneles de analítica: funciones de producto comercial para equipos grandes.
- Acciones posteriores a la fusión, como actualizar el changelog: útiles, pero no aseguran nada.
- Generación automática de tests por un segundo agente: se pospone hasta que C21 (mutación) pueda comprobar que esos tests sirven.
- Copiar el núcleo dentro de cada repo, como hace anti-slop con sus reglas.
- Las 18 reglas de anti-slop en bloque: varias son de estilo; se evalúan una por una contra el banco.

### Fuentes

Páginas leídas:

- [CodeRabbit](https://www.coderabbit.ai/), funciones según su sitio.
- [Cómo medir si tus agentes IA de revisión de seguridad de tu código funcionan bien](https://www.elladodelmal.com/2026/11/como-medir-si-tus-agentes-ia-de.html), resumen del estudio de Airbnb.
- [anti-slop](https://github.com/dmmulroy/anti-slop), README en una copia del 1 de noviembre de 2026.

Vistas solo como resultado de búsqueda, sin abrir la página:

- [Evaluación publicada por Greptile](https://www.greptile.com/benchmarks.md) y [evaluación de Augment](https://www.augmentcode.com/blog/we-benchmarked-7-ai-code-review-tools-on-real-world-prs-here-are-the-results) sobre los mismos repositorios, con resultados que se contradicen.
- [Análisis de DeepSource](https://deepsource.com/blog/ai-code-review-benchmarks) sobre las mediciones de los proveedores.
- [Comparativa de AIMultiple](https://aimultiple.com/ai-code-review-tools) y [alternativas según Kodus](https://kodus.io/en/coderabbit-alternative/).

## Límites de este documento

- Los umbrales marcados como valor inicial no están medidos.
- Ninguna herramienta comercial nombrada se probó sobre código propio.
- El estudio de Airbnb trata solo de revisión de seguridad, sobre un único código base y con pocos casos.

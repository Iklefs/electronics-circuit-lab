# 혼합 신호 계산 모듈 · lab-1

[PRD 8절](../PRD.md)의 기준 회로를 같은 실행 기록으로 검증하는 첫 구현이다. 이 모듈은 새 작업대가 사용할 전기적 연결과 실험 기록을 정의한다. 부품의 화면 위치, 도선이 꺾이는 위치와 외장 배치는 계산에서 분리한다.

## 예제 실행

루트에서 Node.js 22.12 이상과 `npm ci`로 준비한다.

```sh
npm test
npm run --silent simulate
npm run --silent simulate -- simulation/examples/button.json 10000000
npm run build:simulation
```

[버튼 예제](examples/button.json)는 10 kΩ 풀업 저항과 NOT 게이트를 U2 안에 넣었다. 5 V에서 SW1을 누르면 출력 저항 25 Ω, R2 330 Ω과 LED의 동저항 10 Ω에 전류가 흐른다. LED의 순방향 전압을 2 V로 가정하면 전류는 (5 − 2) / (25 + 330 + 10) A다.

| 실험 시각 | SW1 | 입력 | 출력 구동 | 출력 전압 | LED 전류 |
| --- | --- | --- | --- | --- | --- |
| 0 ms | 열림 | 5 V | 0 | 0 V | 0 mA |
| 10 ms | 닫힘 | 0 V | 1 | 약 4.795 V | 약 8.219 mA |
| 20 ms | 열림 | 5 V | 0 | 0 V | 0 mA |

`simulate`는 회로 파일과 종료 시각(ns)을 받는다. 둘 다 생략하면 예제를 20 ms까지 실행한다. 표준 출력에 초기 상태와 확정된 시점별 JSON을 한 줄씩 쓴다. 문제 발생 시 표준 오류로 진단을 출력하고 실패 상태로 끝난다.

## 데이터 계약

- `schema: 1`은 이 문서의 회로 및 기본 모델 버전을 뜻한다. `revision`은 회로를 편집한 쪽이 부여하는 버전 문자열이다. 모델 변경 시 기존 실험을 호환되지 않는 계산 규칙으로 조용히 재실행하지 않는다.
- `ground`는 기준 노드의 이름이다. 같은 범위 안에서 같은 이름을 쓴 핀끼리 전기적으로 연결된다. 두 선이 그림에서 교차하는지만으로 연결을 만들지 않는다. 접속하지 않은 핀에는 서로 다른 이름을 준다.
- `parts`의 `id`는 해당 범위 안에서 고유하다. `chips`의 각 정의는 `id`, `ports`, `parts`를 담는다. `chip` 인스턴스는 `model`로 정의를 선택하고 `pins`로 포트 이름을 바깥 노드에 대응시킨다. 내부 부품과 노드는 `U2/U1`처럼 인스턴스 경로로 식별한다. 이름에 `/`는 쓸 수 없다. 순환 참조는 거부한다.
- 전기량은 문자열로 기록한다. `4.7 kΩ`, `4700 Ω`, `4.7e3`은 저항에서 같다. 단위 생략 시 SI 기본 배율을 적용한다. 접두어는 p, n, µ/μ/u, m, k, M, G, T를 지원한다. 입력 원문은 `simulation.document`에 남는다.
- `events`는 `{ atNs: "10000000", order: 0, id: "SW1", value: true }` 형태다. 시각은 음이 아닌 정수 나노초 문자열이다. 같은 시각의 순번은 중복될 수 없다. 실제로 달라지는 입력은 `dc`의 전압 또는 `switch`의 닫힘 여부다. 한 시각에 도착한 입력은 순번대로 반영하고 한 번만 결과를 확정한다.

| type | 연결과 설정 | 모델 |
| --- | --- | --- |
| `dc` | p, n, value | 이상 전압원. V(p) − V(n)이 value다. |
| `pulse` | p, n, frequency, high, low | HIGH에서 시작하는 듀티비 50% 전압원이다. 각 전환의 절대 시각을 ns로 반올림한다. |
| `resistor` | p, n, value | 음의 저항을 포함한다. 0 Ω은 이상 도선으로 처리한다. |
| `switch` | p, n, closed | 닫히면 단락, 열리면 개방이다. |
| `capacitor` | p, n, value, initial | 초기 전압은 기본 0 V다. 0 F는 현재 모델에서 진단한다. |
| `led` | p, n, forward, resistance, rating | 도통 시 I = (V − forward) / resistance, 차단 시 0 A다. relativeLight는 I / rating이며 1을 넘을 수 있다. |
| `not`, `buf`, `and`, `or`, `xor`, `tri` | inputs, out, vcc, gnd, resistance, low, high | 입력은 게이트 접지 기준이다. 기본 경계는 공급 전압의 30% 이하와 70% 이상이며 출력 저항은 기본 25 Ω이다. tri의 두 번째 입력이 0이면 Z다. |

## 실행과 관찰

```js
import { readFileSync } from "node:fs";
import { createSimulation, voltage } from "./simulation/index.js";

const circuit = JSON.parse(readFileSync("simulation/examples/button.json", "utf8"));
const sim = createSimulation(circuit);
for (const frame of sim.samplesUntil("20000000")) {
  console.log(frame.atNs, voltage(frame, "out", "g"), frame.parts.D1.amps);
}
```

- `current`는 마지막 확정 결과다. `advanceTo(targetNs, events)`는 새 결과 배열을 반환한다. 긴 실행은 `samplesUntil(targetNs, events)`로 한 시점씩 소비한다. 정적 회로는 입력이 없으면 추가 결과가 없다. 요청 시각이 적분 격자 사이에 있어도 화면을 위해 계산을 쪼개지 않는다.
- 새 입력 묶음은 직전까지 진행한 시각보다 뒤에만 추가할 수 있다. 이미 지나간 입력을 수정하려면 기록을 고쳐 새로 시작한다. 시각 0의 조작은 문서에 포함한다. 완료 후 `sim.document`를 JSON으로 저장하면 원본과 추가 입력을 다시 실행할 수 있다.
- 측정값은 V, A, W 단위의 십진 문자열이다. 일반 전류의 양의 방향은 p에서 n, 게이트 전류는 출력 핀에서 외부로 향한다. `voltage(frame, p, n)`은 서로 다른 기준점, 없는 핀, 판정 불가 전압에서 `null`을 반환한다. 분리된 회로의 로컬 기준 전압을 전역 측정값으로 사용하지 않는다.
- `drive`는 0, 1, X, Z 중 하나다. `inputs`에는 전압과 논리값을 함께 남긴다. X의 원인은 `threshold`, `no-reference`, `unknown-driver`, `supply`로 구분한다. X 출력의 영향을 받는 수동 부하 값은 보수적으로 미정 처리한다. Z는 출력 전류가 0이고 외부 풀업으로 핀 전압이 정해질 수 있다.
- 진단은 `SimulationError.code`로 구별한다. `VOLTAGE_CONFLICT`는 양립할 수 없는 전압 조건, `SINGULAR_NETWORK`는 풀 수 없는 연립방정식, `NON_CONVERGENCE`는 반복되는 상태, `NUMBER_RANGE`는 표현 범위 문제다. 실패 시 새 상태를 확정하지 않는다. `advanceTo` 도중 예외가 발생해도 직전 정상 시점은 `current`에 남는다. 실패 전의 모든 중간 결과가 필요하면 반복자나 Worker를 사용한다.

### 브라우저에서 사용하기

```js
import { createRunner } from "./simulation/browser.js";

const runner = createRunner(message => {
  if (message.type === "ready") console.log(message.frame);
  if (message.type === "samples") console.log(message.frames);
  if (message.type === "error") console.error(message.lastValidNs, message.diagnostic);
  if (message.type === "complete") console.log(message.targetNs);
});
runner.load(circuit);
runner.advanceTo("20000000");
// 실험을 떠날 때 runner.stop()을 호출한다.
```

Vite에서 가져오거나 독립 빌드한 `dist/simulation/browser.js`와 해당 assets 디렉터리를 함께 사용한다. 기존 앱 빌드가 dist를 비우므로 두 빌드를 함께 사용할 때는 독립 빌드를 마지막에 실행한다. `load`가 이전 Worker를 종료하고 이전 실행의 응답을 무시한다. `stop`은 실행을 종료한다. 일시정지는 새 계산 요청을 보류하는 방식으로 처리한다. 완료 시각과 마지막 측정 시각은 다를 수 있다. 입력 기록의 영속 저장은 호출자가 담당한다.

## 클록과 저장 소자

[4비트 누산기](examples/accumulator.json)는 레지스터 ACC와 ROM B의 두 값을 더하고 결과를 ACC와 RAM에 동시에 저장한다. D 플립플롭 C는 위로 넘어간 한 비트를 기억한다. 각 자리의 덧셈은 AND, OR, XOR 게이트로 구성했다.

```sh
npm run demo:accumulator
```

| 클록 | 저장 전 | ROM | ACC와 RAM[0] | 자리올림 |
| --- | --- | --- | --- | --- |
| 1 | 0011 | 0001 | 0100 | 0 |
| 2 | 0100 | 0001 | 0101 | 0 |
| 13 | 1111 | 0001 | 0000 | 1 |

예제의 `sum0`를 `xor`에서 `or`로 바꾸면 첫 결과가 0101로 달라진다. `carry0`의 연결은 그대로다. 다음 코드는 회로를 수정하지 않고 두 번째 클록에서 ROM의 다른 주소를 선택해 2를 더한다.

```js
import { readFileSync } from "node:fs";
import { createSimulation } from "./simulation/index.js";

const file = JSON.parse(readFileSync("simulation/examples/accumulator.json", "utf8"));
const sim = createSimulation(file);
const [first] = sim.stepClock("CLK");
console.log(first.parts.ACC.sample); // previous 0011, data 0100, stored 0100
sim.stepClock("CLK", [{ id: "select", order: 0, atNs: "1500000", value: "5 V" }]);
console.log(sim.readMemory("RAM", "0"), sim.readMemory("RAM", "1")); // 0100 0110
```

### 핀과 기억 규칙

`dff`, `register`, `ram`, `rom`은 `vcc`와 `gnd`를 연결한다. 게이트와 같은 입력 전압 기준과 출력 저항을 적용한다. 버스 배열과 이진 문자열은 왼쪽이 최상위 비트다. 한 워드의 길이는 `q`의 폭과 같고 0, 1, X를 저장한다. 초기값을 생략한 비트는 X다.

| type | 연결과 설정 | 모델 |
| --- | --- | --- |
| `clock` | p, n, frequency, initial, high, low | 듀티비 50%인 이상 전압원. 기본 0 V에서 시작해 첫 반주기에 5 V가 된다. `initial: 1`이면 높은 전압에서 시작한다. |
| `dff` | d, q, clock, initial | D 플립플롭. d와 q는 단일 노드 이름이고 initial은 한 글자다. |
| `register` | d[], q[], clock, initial | 지정된 에지에서 전체 워드를 함께 저장한다. |
| `ram` | address[], d[], q[], clock, write, words, defaultWord | 주소를 바꾸면 바로 읽는다. 쓰기는 write가 1인 활성 에지에서 일어난다. |
| `rom` | address[], q[], words, defaultWord | 주소를 바꾸면 바로 읽는다. 쓰기 핀을 지정하면 `READ_ONLY`로 알린다. |

- `edge`는 기본 `rising`이고 `falling`을 선택할 수 있다. 시간 0에서 현재 레벨만 기록한다. 클록이 0에서 1 또는 1에서 0으로 확실히 바뀌어야 저장한다. X를 거친 전환은 건너뛴다.
- D 플립플롭과 레지스터에서 선택 핀 `enable`은 1이면 저장하고 0이면 유지한다. `reset`은 활성 에지에서 1이면 enable에 관계없이 0으로 지운다. enable을 생략하면 1, reset을 생략하면 0이다. 제어가 X면 두 경우가 같은 비트만 확정한다.
- `outputEnable`이 0이면 출력은 Z이고 내부 값은 유지된다. `value`는 저장값 또는 선택한 워드, `drive`는 구동 비트열이다. `outputs`는 핀별 구동 상태와 실제 전압·전류를 담는다.
- `words`는 `{ "0": "0011", "1": "0001" }`처럼 십진 주소 문자열을 키로 쓴다. 주소를 BigInt로 변환하고 명시한 주소와 변경한 주소만 할당한다. 다른 주소는 `defaultWord`를 따른다. 불확실한 주소의 읽기 결과는 X다. 쓰기 가능성이 있는 경우에는 `UNKNOWN_WRITE_ADDRESS`로 중단한다.
- 한 시각의 외부 입력을 모두 적용하고 전압과 조합 논리가 안정된 후 같은 에지의 소자들이 한꺼번에 입력을 읽는다. 같은 주소에서 동시에 읽고 쓰는 경우 다른 레지스터는 쓰기 전 값을 읽고 확정 결과에는 새 워드가 보인다. 새 출력이 다른 소자의 클록을 바꾸면 같은 시각 안에서 다음 묶음을 처리한다. 한 소자에 같은 시각 두 번째 활성 에지가 생기면 `MULTIPLE_CLOCK_EDGES`로 진단한다.
- `sample`에는 저장 순간의 입력, 이전 값과 저장 결과가 남는다. 활성 에지가 없으면 `null`이다. `edges`는 해당 소자가 감지한 활성 에지 수이고 `cycles`는 클록 소스의 완료 주기 수다. 계산이 실패하면 RAM 변경과 레지스터 상태를 함께 취소한다.

### 시간과 기록

`sim.stepClock(id, events)`는 지정한 클록 소스의 한 주기 동안 확정된 모든 결과를 반환한다. 다른 클록과 중간 입력도 함께 처리한다. 긴 구간은 `sim.samplesUntil(sim.clockTargetNs(id), events)`로 나눠 받는다. Worker에서는 `runner.stepClock(id, events)`와 `runner.readMemory(id, address)`를 요청 순서대로 처리한다. 메모리 조회 응답은 `type: "memory"`, `id`, `address`, `value`, `lastValidNs`를 포함한다.

재실행할 때 `sim.document`에 기록된 초기 상태와 입력을 같은 시각까지 재생한다. 실행 중인 RAM의 사본과 진행 시점은 이 문서에 포함하지 않는다. 저장 소자가 있으면 이전 시각의 결과를 재사용하지 않는다. 저장 소자를 가진 여러 일반 칩의 메모리는 독립적이며 `repeat`의 공통 인스턴스로 압축하지 않는다.

이 모델은 이상적인 디지털 타이밍을 가정한다. 셋업·홀드 시간, 준안정 상태, 전원 차단에 따른 데이터 소실은 모델링하지 않는다. 아날로그 파형을 클록으로 쓰면 계산한 시점의 전압으로 판정하므로 적분 간격을 줄여 에지 검출을 검증해야 한다.

## 반복 모듈과 큰 회로

[반복 회로 예제](examples/repeat.json)는 공통 입력과 전원을 연결한 NOT 모듈 10²⁴개 중 마지막 하나를 버퍼로 바꾼다. 아래 코드는 첫 번째, 끝에서 두 번째, 마지막 모듈을 확인한다.

```js
import { readFileSync } from "node:fs";
import { createSimulation, partAt } from "./simulation/index.js";

const doc = JSON.parse(readFileSync("simulation/examples/repeat.json", "utf8"));
const positions = [0n, 10n ** 24n - 2n, 10n ** 24n - 1n];
const parts = positions.map(i => `bank/${i}/U`);
const sim = createSimulation(doc, { observe: { parts } });
for (const frame of [sim.current, ...sim.advanceTo("1000000")]) {
  console.log(frame.atNs, parts.map(path => partAt(frame, path).drive));
}
// 0 ns       [1, 1, 0]
// 1000000 ns [0, 0, 1]
```

- 최상위 `repeat` 부품은 `model`로 일반 칩 정의를 지정한다. `count`와 `overrides[].index`는 앞에 0이 없는 십진 문자열로 저장한다. 위치는 0부터 시작하며 내부 비교에는 BigInt를 쓴다.
- `pins`의 이름은 공통 노드에 연결한다. `null`은 각 복사본이 따로 갖는 내부 노드다. 예제의 `OUT`은 복사본끼리 연결되지 않는다.
- `overrides`에서 특정 위치의 모델이나 핀만 바꿀 수 있다. 예를 들어 `{ "index": "3", "pins": { "OUT": "lamp" } }`를 추가하면 네 번째 복사본만 외부 lamp 노드를 구동한다. 외부로 연결된 핀의 전압은 연결된 노드 이름으로 측정한다.
- 공통 정의에서 출력이 독립적이고 부하와 되먹임이 없는 조합 논리만 묶는다. 일반 인스턴스 한 개와 개별 변경분만 전개한다. 내부 저장 소자나 공유 출력으로 인해 동등성을 보장할 수 없으면 `UNSAFE_REPEAT`로 진단한다. 일반 중첩 칩을 사용할 수 있고 `repeat` 자체의 중첩은 지원하지 않는다.
- 기본 결과의 `frame.repeats`에는 대표 위치와 예외 위치를 기록한다. `partAt(frame, path)`, `voltage(frame, p, n)`은 임의의 위치를 해석한다. 저장할 때는 `sim.document`를 사용한다.

### 계산과 전송

`createSimulation(doc, options)`와 `runner.load(doc, options)`에 같은 옵션을 줄 수 있다.

| 옵션 | 동작 |
| --- | --- |
| `observe: { parts, nodes }` | 요청한 경로의 결과만 전달하며 `partial: true`를 붙인다. 경로 하나라도 잘못되면 `INVALID_PROBE`로 알린다. 회로 계산과 시점은 그대로 유지한다. 옵션을 생략하면 전체 결과를 전달한다. |
| `optimize: false` | 게이트 분리와 결과·계수 재사용을 끄고 전기 회로로 다시 푼다. `repeat`의 압축 표현은 유지하므로 작은 회로에서는 명시적으로 펼친 버전과도 대조한다. |

무부하 게이트는 뒤에서부터 모든 소비자를 확인해 분리한 뒤 입력 순서대로 평가한다. 부하, 전원 핀, 다중 구동, 피드백에 연결된 부분은 전기 회로로 푼다. 저장 상태가 없는 선형 소자·스위치와 분리한 게이트만 있으면 한 실행에서 동일한 전체 입력 조합의 결과를 최대 두 건 보관한다. 새 시각과 순서는 항상 다시 기록한다.

고정 저항, 커패시터, 이상 전압원으로 이루어진 회로에서는 기본 적분 간격이 같은 경우에만 소거 계수를 재사용한다. 매 단계 새로운 전원과 직전 커패시터 전압으로 연립방정식의 우변을 만든다. 전환으로 짧아진 구간과 초기 전압 고정 시점은 다시 푼다. `sim.stats`로 분리한 게이트 수와 재사용 횟수를 확인할 수 있다.

Worker는 측정 결과를 한 번에 1~32개 시점씩 보내고 `samples` 수신 함수의 처리가 끝나면 다음 묶음을 보낸다. 비동기 저장을 기다리려면 수신 함수에서 해당 Promise를 반환한다. 같은 실행의 다음 메시지를 기다리는 Promise를 반환하면 진행할 수 없다. 장시간 실행은 반복자나 Worker에서 받은 결과를 나눠 처리한다. `advanceTo`는 한 요청의 결과 전체를 배열에 담는다.

### 재현 가능한 성능 비교

`npm run bench:simulation`은 같은 Node.js 프로세스에서 예열한 뒤 최적화를 끈 실행과 켠 실행을 번갈아 5회씩 측정한다. 버튼 100회, NOT 160개, RC 100단의 전체 결과를 각각 비교하고 실행 시간 중앙값을 출력한다. [벤치마크](bench.mjs)의 중첩 XOR 1만 개 시험은 첫 게이트, 마지막 게이트와 출력 노드를 선택한다. 입력을 1만 주기 동안 반복하면서 저장본을 한 주기씩 재생한 결과와 연속 실행의 2만 전환을 비교하고 각 시각과 논리값을 확인한다. 조합 논리의 두 입력 상태가 반복되므로 캐시가 작동한다. 별도의 4비트 누산기 시험은 1만 주기의 레지스터, 자리올림과 RAM을 독립적인 산술 계산 및 단계 실행 결과와 비교한다. CPU 명령 해석은 후속 범위다.

## 계산 가정과 검증 범위

이상 전압 조건을 먼저 묶고, 분리된 각 회로에서 기준점을 정한 뒤 희소 노드 방정식을 부분 피벗 소거법으로 푼다. 도선과 전원 전류는 전류 보존식으로 복원한다. 이상 전압 조건이 중복되는 묶음의 전원 전류는 보수적으로 미정 처리한다. 십진 연산은 유효숫자 48자리, 논리 경계와 LED 도통 비교는 36자리를 사용한다. 정밀도 차이가 매우 큰 회로의 정확도는 별도 검증이 필요하다.

커패시터는 후진 오일러법을 쓴다. 기본 `stepNs`는 250000이다. 입력 전환 시각까지 이전 입력으로 적분한 다음 전압을 유지한 채 새 입력을 적용한다. 시정수가 짧은 회로는 간격을 줄여 수렴을 확인해야 한다. 펄스의 최소 반주기는 1 ns다. 실제 소자의 전파 지연, 잡음·온도·손상, LED의 실측 광도와 누설 전류는 모델링하지 않는다.

[기본 테스트](core.test.js), [클록과 저장 테스트](sequential.test.js), [규모·최적화 테스트](scale.test.js), [Worker 테스트](worker.test.js)는 PRD의 일부 인수 조건을 검증한다.

| ID | 확인 범위 |
| --- | --- |
| CPU-01 일부 | 4비트 덧셈 256가지, 자리올림, 게이트 수정과 복원, 동시 저장과 재생 |
| SIM-01 | 분압 전압과 전류, 측정 기준 분리, 초기 전압이 다른 RC 충전 |
| SIM-02 · LAB-02 | 임계값과 부하, X와 Z, 구동 충돌, LED 전류, 칩 경계와 중첩 인스턴스 |
| SIM-03 | 극단 지수, SI 표기, 음수, 0 Ω, 단락과 잘못된 입력 |
| SIM-04 | 펄스, 동시 XOR 입력, 기록 순서, 실시간 입력 재생과 적분 경계 |
| REL-01 · PERF-01 · SCALE-01 | 실패 시 상태 유지, 정적 회로의 추가 기록 없음, 직렬 저항 1,000개 |
| PERF-02 · SCALE-01 | 기준 실행 대조, 독립 모듈 10²⁴개, 일부 변경과 복원, RC 계수 재사용, 전송 순서 |

일반 칩은 각 인스턴스를 전개한다. 부품 개수에 고정 상한은 없지만 실제 메모리와 계산 시간이 필요하다. 장시간 혼합 회로 실행과 저장 장애 복구, 실물 대조, 전체 UI 성능은 검증 전이다. 기존 작업대의 파일 변환과 화면 연결도 후속 범위다.

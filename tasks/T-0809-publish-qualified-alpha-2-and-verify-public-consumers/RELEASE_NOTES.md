# HADARA 0.6.0-alpha.2 — SQLite workflows and imported-history reads

## 한국어

HADARA `0.6.0-alpha.2`는 SQLite 작업 흐름과 가져온 작업 이력의 조회 개선을 담은 프리릴리스입니다. 새 프로젝트에서는 캡슐 Markdown을 만들지 않고 작업 생성, 작성, 실제 검증, handoff, 종료까지 진행할 수 있습니다. 기존 파일 기반 프로젝트는 명시적인 검토와 마이그레이션을 통해 SQLite를 선택합니다.

이 버전은 npm `next`와 GitHub prerelease로 제공됩니다. 안정 채널 `latest`의 승격은 별도 절차입니다.

### 주요 기능

- **일반 CLI에서 SQLite 작업 수행:** `task status`, `task create`, revision을 확인하는 편집·적용, 실제 명령 검증, 명시적인 완료 판단, `task close`를 같은 저장소 상태에 연결합니다. 검사 성공만으로 모든 완료 조건이 자동 충족되지는 않습니다.
- **필요할 때 문서 출력:** TASK, HANDOFF, EVIDENCE, Board 뷰를 요청하여 생성할 수 있습니다. 생성된 문서의 작성·삭제는 DB revision이나 종료 증명을 바꾸지 않습니다.
- **검증 가능한 이전과 복구:** 일관된 백업, 검증된 복원, 범위를 선택한 교환, 명시적인 workspace 연결을 제공합니다. Git에 포함되지 않는 DB와 백업은 보존해야 할 프로젝트 데이터입니다.
- **기존 이력 보존:** 파일 프로젝트에서 가져온 원문, 증거, 실패 기록과 미해결 참조를 유지합니다. 가져온 과거 증명이 현재 작업의 성공으로 자동 승격되지는 않습니다.

### alpha.2에서 개선한 점

가져온 이력을 조회할 때 반복하던 인코딩·검증 준비와 목록 구성 작업을 줄였습니다. 전체 이력의 무결성 검사는 각 읽기·쓰기 트랜잭션의 SQLite snapshot에 연결되며, 화면에 표시되지 않는 이력도 검사합니다. 열린 연결을 다시 사용하는 경우에도 authority와 store generation을 확인합니다.

추가 회귀 검사는 조회 범위 밖 원문·projection 손상, 연결 유지 중 발생한 변경, 진단과 authority 검사, cleanup, 커밋 이후 오류 보고를 다룹니다. 조회 성능의 구체적인 수치는 동일한 패키지·fixture·호스트를 사용한 별도 측정 기록과 함께 해석해야 합니다.

### 설치 및 시작

검증 대상 런타임은 **Node.js 22.23.5**입니다. 버전을 고정하여 설치하려면 다음을 사용합니다.

```bash
npm install -g hadara@0.6.0-alpha.2
hadara version --json
```

새 프로젝트 디렉터리에서 먼저 Init 계획을 확인합니다.

```bash
hadara init --preset standard --json
```

출력된 계획을 검토한 뒤 해당 `planHash`로 적용하고 작업 상태를 조회합니다.

```bash
hadara init --preset standard --execute --plan-hash <planHash> --json
hadara task status --json
```

기존 파일 프로젝트는 현재 authority를 유지합니다. SQLite 이전은 [작업 흐름 문서](https://github.com/ictseoyoungmin/HADARA/blob/v0.6.0-alpha.2/docs/TASK_WORKFLOW_COMMANDS.md)의 검토된 migration 절차를 따릅니다. SQLite 프로젝트를 다른 환경에 복제한 경우에는 검증된 백업을 복원하거나 기존 store를 명시적으로 연결해야 합니다.

### 지원 범위

플랫폼 범위는 **native Linux·Windows, Node.js 22.23.5, 로컬 파일시스템**입니다. 운영체제 간 이전에는 검증된 닫힌 snapshot을 사용합니다. 하나의 live DB를 Windows와 WSL에서 동시에 여는 구성, 네트워크 공유 DB, 자동 multi-host 병합은 이 범위에 포함되지 않습니다. Windows의 directory fsync 제한도 유지됩니다.

## English

HADARA `0.6.0-alpha.2` is a prerelease of the SQLite task workflow with improvements to imported-history reads. New projects can create, author, validate, hand off and close tasks without creating capsule Markdown files. Existing file-based projects select SQLite through an explicit, reviewed migration.

This version uses npm `next` and a GitHub prerelease. Promotion of the stable `latest` channel is a separate decision.

### Features

- **SQLite through the ordinary CLI:** task status and creation, revision-checked edits, actual validation commands, explicit acceptance and guarded close share the same stored state. Passing a command does not automatically satisfy every acceptance criterion.
- **Documents on request:** generate TASK, HANDOFF, EVIDENCE and Board views when needed. Creating or deleting these projections does not change a DB revision or close proof.
- **Verified transfer and recovery:** consistent backups, verified restore, scoped exchange and explicit workspace attachment preserve the selected store identity. Ignored databases and backups remain durable project data that must be retained.
- **Preserved legacy history:** imported originals, evidence, failures and unresolved references keep their meaning. A historical proof does not automatically establish current success.

### Changes in alpha.2

Imported-history reads avoid repeated encoding and validation preparation, and reduce unnecessary work when constructing task lists. Complete history validation remains bound to each read or write transaction's SQLite snapshot, including history outside the displayed page. Reused connections also check the selected authority and store generation.

Additional regressions cover off-page raw and projection corruption, changes between operations on held connections, diagnostics, authority inspection, cleanup and accurate reporting after a committed operation. Performance observations are workload-specific and should be read with their exact package, fixture and host identities.

### Install and start

The qualified runtime target is **Node.js 22.23.5**. Install the exact prerelease and confirm the invoked CLI:

```bash
npm install -g hadara@0.6.0-alpha.2
hadara version --json
```

In a new project directory, inspect the Init plan:

```bash
hadara init --preset standard --json
```

After reviewing it, apply its returned `planHash` and inspect the project:

```bash
hadara init --preset standard --execute --plan-hash <planHash> --json
hadara task status --json
```

Existing file projects keep their selected authority. Follow the reviewed migration procedure in [Task Workflow Commands](https://github.com/ictseoyoungmin/HADARA/blob/v0.6.0-alpha.2/docs/TASK_WORKFLOW_COMMANDS.md) to adopt SQLite. A clone of a SQLite project must restore a verified backup or explicitly attach its store before DB work can continue.

### Platform boundary

The platform scope is **native Linux and Windows, Node.js 22.23.5, and local filesystems**. Cross-environment transfer uses verified closed snapshots. Simultaneous Windows/WSL access to one live DB, network-share databases and automatic multi-host merging are outside this scope. Windows directory-fsync limitations remain explicit.

## Measured imported-history reads / 이력 조회 측정

The installed alpha.2 package completed all 120 samples on the same retained 804-capsule / 4,443-evidence fixture. Each row has 30 samples; all complete response bytes match the retained alpha.1 reference.

동일한 보존 fixture에서 설치된 alpha.2로 120회 측정을 완료했습니다. 각 행은 30개 표본이며, 모든 전체 응답 바이트가 기존 alpha.1 결과와 일치합니다.

| Workload / process mode | Retained alpha.1 p95 | Fresh alpha.2 p95 |
|---|---:|---:|
| Full status / cold | 20.688 s | 5.943 s |
| Full status / warm | 17.743 s | 4.947 s |
| List / cold | 18.846 s | 5.349 s |
| List / warm | 19.684 s | 4.520 s |

All four groups meet the declared 8-second p95 budget. Alpha.1 values reuse S7 observations; the baseline was not rerun. Process-cold does not clear operating-system caches, and these fixed-host results do not establish Windows latency or a universal speed guarantee.

네 구간 모두 사전에 정한 p95 8초 기준을 통과했습니다. alpha.1은 S7에서 보존한 관측이며 이번에 재실행한 기준값은 아닙니다. 새 프로세스 측정도 OS 캐시를 비우지는 않으며, 이 결과는 Windows 지연이나 모든 환경의 속도를 보장하지 않습니다.

[Full qualification and raw evidence / 전체 검증과 원자료](https://github.com/ictseoyoungmin/HADARA/blob/v0.6.0-alpha.2/tasks/T-0808-accelerate-imported-history-reads-and-qualify-the-sqlite-prerele/QUALIFICATION.md)

## Retained package / 보관된 패키지

| Item | Value |
|---|---|
| Package | `hadara@0.6.0-alpha.2` |
| Tarball | `hadara-0.6.0-alpha.2.tgz` |
| Bytes | `663838` |
| SHA-256 | `131e5ef7c20bae6a9d2bc6ffb6cdfefb59a759dd013e538ecb45cb3d39c9c43f` |
| Files | `352` |

The attached tarball, checksum and manifest identify the retained package. Publication uses these bytes without rebuilding or repacking them.

첨부한 tarball, checksum, manifest가 보관된 패키지를 식별합니다. 배포 과정에서는 이 파일들을 다시 빌드하거나 패킹하지 않습니다.

## Documentation / 문서

- [CLI and JSON contracts](https://github.com/ictseoyoungmin/HADARA/blob/v0.6.0-alpha.2/docs/CLI_JSON_CONTRACT.md)
- [Task workflow commands](https://github.com/ictseoyoungmin/HADARA/blob/v0.6.0-alpha.2/docs/TASK_WORKFLOW_COMMANDS.md)
- [Storage and recovery design](https://github.com/ictseoyoungmin/HADARA/blob/v0.6.0-alpha.2/docs/design/DB_CAPSULE_STORE.md)
- [Release qualification and publication process](https://github.com/ictseoyoungmin/HADARA/blob/v0.6.0-alpha.2/docs/RELEASE_READINESS.md)

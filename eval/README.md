#### Shared Options

| Name | Description | Range | Default |
| :- | :- | :- | :- |
| `--agent` | Define scripts to inject (in order). | `<path>[,<path>]*` | – |
| `--name` | Name results file. | `<name>` | Last script name |
| `--split` | Delineate dataset subset. | `<size>[,<offset>]` | `∞,0` |
| `--workers` | Define worker pool size. | `<N>` | `1` |
| `--timeout` | Limit time per task (seconds). | `<s>` | `600` (WebArena), `60` (diff) |
| `--no-headless` | Show the browsers. | – | – |
| `--verbose` | Log details. | – | – |

#### WebArena Options

| Name | Description | Range | Default |
| :- | :- | :- | :- |
| `--tasks` | Select tasks by ID. | `<id>[-<id>][,…]` | `0-811` |
| `--one-per-url` | Select first task per start URL. | – | – |
| `--with-map` | Include map tasks. | – | – |
| `--without-wikipedia` | Exclude Wikipedia tasks. | – | – |
| `--llm-judge` | Include LLM-judged tasks. | – | – |
| `--resume` | Continue results directory. | `<results-date>` | – |
| `--trace` | Record Playwright traces. | – | – |
| `--incus` | Define sites instance. | `<instance>` | `webarena` |
| `--sites-host` | Define sites host. | `<host>` | Instance IP |

#### Diff Options

| Name | Description | Range | Default |
| :- | :- | :- | :- |
| `--urls` | Define URLs file. | `<path>` | `eval/eval_diff/urls.txt` |
| `--threshold` | Define max. GUI snapshot diff ratio. | `<0..1>` | `0.01` |
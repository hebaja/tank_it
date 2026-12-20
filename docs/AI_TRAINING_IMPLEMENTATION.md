# IA dos tanques — roteiro de implementação e validação

Atualizado em: 18/12/2026.

## Resultado atual — jogo completo

**Entregue e validada para partidas completas como IA básica**, no mapa atual,
com 2–4 participantes. Não é uma promessa de adversário imbatível ou anticheat.

- Arena real: paredes destrutíveis/duras, barris, óleo, tiros, munição e fechamento.
- Rede `combat-v2`: **36 → 64 → 64 → 6**, treinada com DQN, demonstrações e
  imitação balanceada; navegação recebe um waypoint calculado no mapa.
- Inferência **no navegador**, sem Python para jogar. No lobby, adicione AI a uma
  cor livre antes de Start Game; seu tanque continua no teclado.
- Teste separado de quatro tanques: **22/100 vitórias contra três programados**,
  contra **3/100** da referência aleatória. Em tempo real: **3/10**. São amostras,
  não desempenho garantido contra humanos ou em outros mapas.
- CI aprovada e **dois rounds online completos** com os pesos finais, transferência
  dos bots e persistência, depois de corrigir o encerramento de um humano órfão.

**Para estudar:** comece em **5.10**; os arquivos/funções e seus motivos estão nas
etapas correspondentes. **5.16** reúne uso, verificação e limites finais. O
[relatório JSON](AI_COMBAT_V2_EVALUATION.json) guarda hashes e resultados verificáveis.

## Objetivo e limites

**Escopo inicial (etapas 1–4):** completar o treino local DQN em PyTorch sobre o Phaser real, sem depender do
backend C#, SignalR ou banco. Arquitetura preservada: **6 → 32 → 32 → 6**.
O primeiro cenário usa agente azul e alvo vermelho **parado**, nos pontos do mapa,
sem paredes internas, óleo ou barris. Não representa ainda um adversário competitivo.
Não se promete aprendizado só porque o programa executa: avaliação mede o resultado.

Este arquivo registra o que mudou, onde e por quê, no estilo do roteiro do radixbot.
Cada entrega relevante inclui código, testes, atualização deste registro e commit.
Mensagens de erro e logs de execução são em inglês; explicações são em português.

**Escopo ampliado por solicitação de 18/12 (etapa 5, concluída):** levar a rede
ao mapa completo e à partida normal, com 2–4 tanques, obstáculos destrutíveis e
indestrutíveis, barris, óleo, projéteis e fechamento da arena. O sucesso contra alvo
parado não aprova essa entrega. A nova arquitetura é versionada separadamente:
**36 → 64 → 64 → 6**. Os checkpoints antigos continuam válidos apenas
para seu schema/cenário original, não são convertidos silenciosamente.

**Versão entregue da etapa 5:** `combat-v2`,
com a mesma arquitetura, mas sensores de rota corrigidos (seção 5.7). As tabelas
anteriores de `combat-v1` são histórico das tentativas, não o modelo publicado.

## Panorama do treinamento inicial — histórico das etapas 1–4

- **Entregue:** treino e avaliação do duelo azul/vermelho, alvo parado e posições
  fixas, com variação da orientação inicial. Não é ainda a IA do jogo completo.
- Foram concluídas duas corridas principais, de 500 e 1.500 episódios. O checkpoint
  recomendado é o da segunda: `ai/runs/overnight-train-angles90-20261218/checkpoint.pt`.
- Em 30 orientações de teste até ±90°, a rede inicial venceu 0, a política
  aleatória venceu 2 e a rede treinada venceu 30. Avaliações não alteraram os pesos.
- Em ±180°, a rede treinada venceu 29/30; em tempo real até ±90°, venceu 9/10.
  Esses resultados são amostras, não promessa de perfeição ou de generalização para mapas.
- Para aprender o fluxo, comece pela **seção 4.7**. Para executar o modelo e revisar
  os artefatos, use a **seção 4.8**. Métricas e falhas estão na **seção 4.3**.

## Como ler o detalhamento

Cada etapa abaixo identifica seus arquivos e os símbolos que implementam a entrega.
**Novo** significa criado nesta task; **alterado** já existia e teve comportamento
modificado; **reutilizado** já existia e não foi alterado. Um arquivo alterado pode
conter métodos novos. Métodos de classe também são funções, mas pertencem a um objeto.

Callbacks sem nome são identificados pelo evento que atendem. A seção 5 preserva
cronologicamente as tentativas, inclusive versões rejeitadas: trechos “em andamento”
descrevem aquele momento do trabalho. O resultado atual é o panorama acima/5.16;
não confunda um checkpoint intermediário com o artefato publicado.
Arquivos de tipos, dependências e entrada do programa não necessariamente definem
funções: isso é indicado explicitamente, sem inventar uma função para cada arquivo.
Os caminhos dos títulos são links relativos a este documento.

## Situação das etapas

| Etapa | Conteúdo                                                             | Situação  |
| ----- | -------------------------------------------------------------------- | --------- |
| 1.1   | Inventário, decisões e roteiro                                       | Concluída |
| 1.2   | Episódios, recompensa, estado final e reset no Phaser                | Concluída |
| 1.3   | Protocolo validado entre jogo e Python                               | Concluída |
| 2.1   | Replay buffer e atualização DQN                                      | Concluída |
| 2.2   | Treino, checkpoint e retomada dos pesos                              | Concluída |
| 3.1   | Avaliação sem aprendizado e comparação aleatória                     | Concluída |
| 3.2   | Testes integrados, comandos e evidências                             | Concluída |
| 4     | Treino acompanhado, comparação e roteiro de estudo                   | Concluída |
| 5     | Arena completa, currículo, inferência no navegador e bots na partida | Concluída |

## 1.1 Inventário e decisões

**Entrada:** cena envia observações e executa ações continuamente por janelas de
aproximadamente 100 ms; não existem resultados, reset ou otimização dos pesos.

**Criado:** `docs/AI_TRAINING_IMPLEMENTATION.md` (este roteiro).

**Decisões:**

- Reutilizar `StepResult` e `Experience`, preservando `endedByDestruction` e
  `timeLimitReached`. Recompensas iniciais: vitória +50, derrota -50, demais 0.
- Limite externo de passos por episódio (padrão 300). Destruição é terminal;
  corte por tempo permite bootstrap no DQN. Falha de transporte aborta, não vira derrota.
- Uma decisão pendente por vez, com identificador, episódio e passo para detectar
  respostas duplicadas/atrasadas. Capturar sensores terminais antes de destruir objetos.
- Reiniciar objetos da arena, não reconectar WebSocket nem recriar mapa/colliders.
- Manter seis sensores e alvo parado. Não adicionar recompensas por mirar ou atirar
  que poderiam esconder falta de aprendizado do objetivo real.
- Rede principal + rede-alvo, replay em RAM, epsilon-greedy, Huber loss, Adam e
  clipping de gradientes. Avaliação não altera memória, pesos ou epsilon.
- Métricas em JSONL, checkpoints locais fora do Git. Carregar somente arquivos
  confiáveis e verificar compatibilidade antes de usar.

**Verificação inicial:** árvore de trabalho limpa. A skill `codebase-memory` foi
consultada; índice de 27/10 está desatualizado para estes arquivos. A implementação
é baseada na leitura direta do código atual, sem tratar o grafo como prova de cobertura.

### 1.1.1 Arquivo criado: este roteiro

[`docs/AI_TRAINING_IMPLEMENTATION.md`](AI_TRAINING_IMPLEMENTATION.md) não contém
funções executáveis. Existe para ligar cada decisão aos arquivos, funções, testes
e comandos correspondentes. Também registra o que foi validado e o que ainda não
foi demonstrado, para não confundir integração funcionando com IA já treinada.

As etapas seguintes atualizaram este mesmo arquivo junto de suas entregas; ele
não foi recriado em cada etapa. O detalhamento por função foi acrescentado na
revisão documental solicitada depois da implementação, sem alterar o programa.

## 1.2 Episódios no Phaser

**Alterados:**

- `frontend/game/src/game/contracts.ts`: observação/ação e envelope `TrainingMessage`.
- `frontend/game/src/game/scenes/TrainingScene.ts`: resultado por ação, snapshot antes da destruição,
  +50/-50, corte por passos, publicação após física (`POST_UPDATE`) e recriação dos tanques/munição.
- `frontend/game/src/game/scenes/TrainingScene.test.ts`: substitui testes do ciclo antigo por
  cenários do protocolo novo, resultados finais, reset, tempo, limpeza e mensagens inválidas.
- `frontend/game/src/game/objects/Projectile.ts`: remove listener de bordas ao destruir, evitando
  acúmulo entre tiros/episódios; preserva movimento multiplayer.
- `frontend/game/src/game/objects/Projectile.test.ts`: testa remoção do mesmo callback registrado.

**Fluxo:** janela de ação dura aproximadamente 100 ms de cena, arredondada aos frames
(não é simulador determinístico de passo fixo). Após física envia um resultado, depois espera
pausado. Em término/corte aceita apenas `reset` ou `stop`. O reset limpa grupos, sem duplicar
mapa/colliders/socket, e restaura tanques e munição. `episodeSteps` na URL altera o padrão 300
para testes (inteiro entre 1 e 10000).

O inimigo não atira: -50 é implementado/testado, mas não ocorre naturalmente contra esse alvo.

### 1.2.1 Arquivo alterado: contratos do jogo

[`frontend/game/src/game/contracts.ts`](../frontend/game/src/game/contracts.ts)
**não define funções**. Define os formatos que o TypeScript usa para conferir o
código antes da execução:

| Símbolo           | Situação | O que define e por que existe                                                                                                               |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `Observation`     | Novo     | Obtém o tipo de retorno de `Tank.getObservation`. Evita manter uma segunda definição divergente dos seis sensores.                          |
| `Action`          | Novo     | União `0 \| 1 \| 2 \| 3 \| 4 \| 5`. Restringe os comandos reconhecidos pelo tanque no código TypeScript.                                    |
| `StepResult`      | Alterado | Usa `Observation` e reúne recompensa, destruição, corte por tempo e `info`. Separa o resultado da simulação do comando escolhido pela rede. |
| `TrainingMessage` | Novo     | Envolve `StepResult` com `type`, `requestId`, `episode` e `step`. Permite associar cada resposta à solicitação e ao episódio corretos.      |

Esses tipos não validam o JSON que chega pela rede em tempo de execução. Essa
responsabilidade pertence a `receiveCommand` no jogo e ao protocolo Python.

### 1.2.2 Arquivo alterado: cena de treinamento

[`frontend/game/src/game/scenes/TrainingScene.ts`](../frontend/game/src/game/scenes/TrainingScene.ts)
é o ambiente de treino: executa a física e mede o resultado. **Não ajusta pesos.**

| Função/método              | Situação                              | Quem chama e por que existe                                                                                                                                                                                                              |
| -------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create()`                 | Alterado                              | O Phaser chama ao iniciar a cena. Valida `episodeSteps`, guarda a camada de spawn e monta arena/grupos/tanques/colisões. Conecta depois do evento `CREATE`, quando a cena já pode ser pausada corretamente.                              |
| `connectToPython()`        | Alterado                              | Chamado após `CREATE`. Abre um único WebSocket, pausa a simulação e liga os callbacks de abertura, mensagem e falha. Na abertura envia o primeiro resultado `reset`, em vez de pedir uma ação sem contexto.                              |
| `sendResult(type, result)` | Novo                                  | Chamado na abertura, em `publishStep` e no reset. Recebe o tipo e o resultado, incrementa `requestId`, envia o envelope JSON e espera pausado. Evita que tiros e recarga avancem enquanto Python decide.                                 |
| `receiveCommand(event)`    | Novo, substitui `receiveAction`       | Chamado por `connection.onmessage`. Confere identificador, tipo e ação inteira entre 0 e 5; trata `stop`, `reset` ou inicia uma ação. Desconta a espera do relógio dos tweens e agenda o fim da janela de 100 ms.                        |
| `makeResult(): StepResult` | Novo                                  | Chamado ao montar um resultado. Devolve sensores atuais ou o snapshot terminal, recompensa, flags e diagnóstico. Centraliza a montagem para abertura, passo e reset não enviarem formatos diferentes.                                    |
| `finishAction()`           | Novo                                  | Chamado pelo timer ou pela colisão terminal. Troca `acting` por `finishing`, remove o timer e agenda `publishStep` no `POST_UPDATE`. Evita publicar sensores antes de a física do frame terminar.                                        |
| `publishStep`              | Nova propriedade com função           | Executada uma vez no `POST_UPDATE`. Incrementa o passo, monta o resultado, marca se precisa de reset, zera a recompensa pendente e envia `step_result`. Impede repetir a mesma recompensa no passo seguinte.                             |
| `resetEpisode()`           | Novo                                  | Chamado por `receiveCommand` após término/corte. Destrói tiros/tanques, avança o episódio, limpa contadores/snapshot, recria os tanques e envia `reset`. Mantém mapa, colisores e socket para não acumular recursos.                     |
| `update()`                 | Alterado                              | O Phaser chama a cada frame ativo. Reaplica movimento/giro durante a janela, mas não repete tiro. Aborta se algum tanque desaparecer sem snapshot terminal, pois isso produziria um resultado inválido.                                  |
| `createCollisions()`       | Alterado                              | Chamado uma vez por `create`. Registra colisores entre tanques, projétil/tanque e projétil/projétil. A mudança relevante registra o término antes da destruição.                                                                         |
| Callback projétil × tanque | Alterado dentro de `createCollisions` | A física chama ao colidir. Ignora objetos inativos e o dono do tiro; captura sensores antes de destruir, define +50/-50 uma única vez e chama `finishAction`. Existe para preservar a observação final e atribuir o resultado ao agente. |
| `disconnectFromPython()`   | Alterado                              | Chamado no desligamento ou parada. Agora também remove `publishStep` pendente do `POST_UPDATE`, além de limpar timers, callbacks e conexão. Evita publicação depois de a execução encerrar.                                              |

Os métodos abaixo **já existiam e foram reutilizados**, mas são necessários para
entender como as funções novas operam:

| Método/callback reutilizado  | Por que participa do fluxo                                                                                                                                                                                                 |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `constructor()`              | Dá à cena a chave `TrainingScene`, usada pelo Phaser para identificá-la.                                                                                                                                                   |
| `preload()`                  | Carrega mapa, tileset e recursos de tanque/projétil/munição antes de criar objetos.                                                                                                                                        |
| `createMap()`                | Monta somente o piso, configura câmera/limites e devolve a camada `tanks_spawn`. Fornece posições válidas sem incluir obstáculos nesta primeira tarefa.                                                                    |
| `createGroups()`             | Cria grupos físicos de tanques e projéteis. Os mesmos grupos continuam ligados aos colisores após cada reset.                                                                                                              |
| `createTanks(layer)`         | Lê os spawns azul/vermelho, cria dois tanques novos, vincula os inimigos e desliga seus `Tank.update` automáticos. Assim teclado e bot de regras não disputam o controle com Python. Também recompõe a munição ao resetar. |
| Callback projétil × projétil | Destrói ambos os tiros ativos ao colidirem, preservando essa regra física; não concede recompensa de interceptação neste MVP.                                                                                              |
| `pauseSimulation()`          | Guarda o instante real da pausa e chama `sys.pause`. Permite descontar essa espera dos tweens ao receber uma ação.                                                                                                         |
| `startResponseTimeout()`     | Usa timer do navegador, não da cena, para detectar ausência de resposta em 5 s mesmo com a física pausada.                                                                                                                 |
| `stopControl(reason)`        | Zera velocidade, pausa, desconecta e registra o motivo. Falha de transporte encerra a execução sem fabricar derrota ou experiência.                                                                                        |

`requestAction` e `receiveAction` pertenciam ao fluxo anterior. Os nomes atuais
são `sendResult` e `receiveCommand`. Não foi criada uma função chamada `step(action)`:
a responsabilidade de um passo está dividida entre receber a ação, executá-la,
`finishAction` e `publishStep`.

### 1.2.3 Arquivo alterado: testes da cena

[`frontend/game/src/game/scenes/TrainingScene.test.ts`](../frontend/game/src/game/scenes/TrainingScene.test.ts)
foi refeito para o protocolo de episódios. Seus auxiliares são de teste, não parte
do jogo enviado ao navegador:

| Função/auxiliar                     | Por que existe                                                                                                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setup()`                           | Monta cena, mapa com dois spawns, grupos, relógio, eventos e socket simulados. Permite testar uma decisão sem iniciar Phaser/WebSocket reais.                         |
| `last()` dentro de `setup`          | Lê e converte a última mensagem enviada. Permite verificar o resultado exato publicado pela cena.                                                                     |
| `command(data)` dentro de `setup`   | Simula a resposta de Python com o identificador do pedido atual. Evita duplicar a preparação de mensagens em cada teste.                                              |
| `advance()` dentro de `setup`       | Executa o callback do timer e emite `postupdate`. Reproduz a ordem “janela encerrada → física concluída → resultado”.                                                 |
| `Events.once/off/emit`              | Simulam registro, remoção e emissão única dos eventos. Tornam observável se a cena espera a física e limpa listeners.                                                 |
| `Socket.constructor/receive`        | Registram as conexões simuladas e entregam JSON ao `onmessage`. `send` e `close` são mocks para inspecionar envio e encerramento.                                     |
| `Tank` simulado: construtor e mocks | Guarda instâncias/argumentos e simula observação, ação, velocidade e destruição. `destroy` marca o tanque inativo, permitindo detectar leituras depois da destruição. |
| Callbacks `beforeEach/afterEach`    | Isolam relógio, globais e mocks entre testes; impedem que um cenário contamine o seguinte.                                                                            |

Os callbacks de `it`/`it.each` não têm nomes de função próprios. Estas são as
famílias da entrega 1.2, totalizando **13 casos**, incluindo os parametrizados.
Os testes acrescentados depois estão descritos na etapa 4:

| Verificação                               | Por que existe                                                                                     |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Criação de dois tanques e `reset` limpo   | Confirma episódio 1, passo 0 e recompensa inicial 0.                                               |
| Movimento mantido e resultado após física | Confirma que sensores não são enviados prematuramente.                                             |
| Tiro único e resposta duplicada           | Evita gastar munição a cada frame ou executar duas decisões ao mesmo tempo.                        |
| Destruição do inimigo/agente, dois casos  | Confirma snapshot antes do `destroy`, recompensa +50/-50 uma só vez e reset posterior.             |
| Corte por limite e reset                  | Confirma limpeza de grupos sem duplicar colisores/socket.                                          |
| Comando inválido, quatro casos            | Rejeita ação 6, ação textual, reset fora de hora e identificador incorreto sem inventar transição. |
| `stop` do Python                          | Confirma encerramento e remoção dos timers.                                                        |
| Timeout durante pausa e shutdown          | Confirma que a proteção funciona mesmo com a cena pausada e pode ser limpa.                        |
| Relógio dos tweens                        | Confirma que o tempo esperando Python não vira avanço de recarga.                                  |

### 1.2.4 Arquivos alterados: projétil e regressão de limpeza

[`frontend/game/src/game/objects/Projectile.ts`](../frontend/game/src/game/objects/Projectile.ts):

| Função/método             | Situação                    | Por que existe ou foi alterado                                                                                                        |
| ------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `handleWorldBounds(body)` | Nova propriedade com função | Destrói somente este projétil quando seu corpo alcança a borda. Guarda uma referência estável de callback para ser removida depois.   |
| `constructor(...)`        | Alterado                    | Registra `handleWorldBounds` no evento `worldbounds`, em vez de uma função anônima sem referência para limpeza.                       |
| `destroy(fromScene?)`     | Alterado                    | Remove exatamente o listener registrado antes de chamar o destrutor do Phaser. Evita listeners acumulados após muitos tiros e resets. |

[`frontend/game/src/game/objects/Projectile.test.ts`](../frontend/game/src/game/objects/Projectile.test.ts):

- Callback novo de `it('removes its exact listener when destroyed between episodes', ...)`:
  verifica identidade do callback passado a `on` e a `off`, não apenas a existência de uma remoção.
- `createScene()` e `createProjectile(overrides)` são auxiliares existentes
  **reutilizados sem alteração**. Já disponibilizavam o mock de `world.off` e
  devolviam `world`, permitindo observar a limpeza sem iniciar a física real.
- Os demais testes de identidade, dono, cor e velocidade foram preservados para
  proteger o comportamento de projéteis usado também fora do treino.

## 1.3 Protocolo jogo/Python

**Criados:** `ai/protocol.py`, `ai/test_protocol.py`.
**Alterado:** `ai/server.py`; este documento acompanha as etapas 1.2 e 1.3.

`reset` fornece observação inicial; `step_result` fornece `StepResult`.
Python responde `action`, `reset` ou `stop`, sempre ecoando o identificador recebido.
Resultados finais são processados antes de qualquer reset, sem ligar episódios distintos.

Cada pedido contém `requestId`, `episode`, `step`, `type` e `result`. Python rejeita sensores
não finitos, flags inválidas, reset com recompensa e mensagens fora de sequência. Falhas de
transporte abortam sem inventar transição. Atualizar navegador e servidor juntos.

**Validação:** 103 testes do jogo e 5 testes Python de protocolo passaram. A contagem do jogo
mudou por substituição dos testes do protocolo antigo. TypeScript/lint fazem parte do fechamento.

### 1.3.1 Arquivo criado: validação do protocolo

[`ai/protocol.py`](../ai/protocol.py) existe para transformar JSON externo em dados
confiáveis **antes** de eles alcançarem a memória e a atualização dos pesos.

| Função/método               | Entrada → saída e motivo                                                                                                                                                                      |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `observation(value)`        | Lista recebida → seis `float` finitos. Rejeita tamanho errado, booleanos e NaN/infinito; evita alimentar a rede com sensores inválidos.                                                       |
| `GameResult.parse(message)` | Dicionário da mensagem → `GameResult` validado. Confere tipo, identificadores, recompensa, flags, `info` e regras de reset; traduz os campos externos para a representação usada pela sessão. |
| `Sequence.__init__()`       | Inicia `previous = None`. Cada sessão tem seu próprio histórico de sequência.                                                                                                                 |
| `Sequence.accept(result)`   | Recebe `GameResult`, valida a progressão e guarda o último aceito; não devolve uma ação. Rejeita duplicatas, saltos, troca indevida de episódio e passo depois do término sem reset.          |

`GameResult` é uma dataclass imutável: seu construtor é gerado por `@dataclass`,
não escrito manualmente. `parse` valida o conteúdo; `Sequence.accept` valida a
ordem. São responsabilidades separadas porque uma mensagem bem formada ainda
pode ser uma resposta atrasada de outro passo.

### 1.3.2 Arquivo criado: testes do protocolo

[`ai/test_protocol.py`](../ai/test_protocol.py): todas as funções abaixo são novas.

| Função/método                                             | O que verifica e por que existe                                                                                            |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `message(...)`                                            | Fabrica um envelope válido com campos substituíveis. Simplifica criar mensagens boas e adulterar apenas o campo sob teste. |
| `ProtocolTests.test_episode_sequence_and_timeout_reset()` | Aceita reset → passo com corte → reset seguinte; protege o caminho normal entre episódios.                                 |
| `test_duplicate_and_cross_episode_transition_rejected()`  | Rejeita duplicatas e troca de episódio fora de hora; evita registrar a mesma ação duas vezes ou unir episódios.            |
| `test_terminal_requires_reset()`                          | Exige reset após destruição; impede continuar usando um tanque destruído.                                                  |
| `test_bad_data_rejected()`                                | Rejeita sensores/recompensa/flags/diagnóstico inválidos antes do aprendizado.                                              |
| `test_reset_cannot_have_reward_or_terminal_flags()`       | Garante que a observação inicial não carregue recompensa/término do episódio anterior.                                     |

Os quatro últimos métodos também pertencem a `ProtocolTests`. `unittest.main()`
é uma função da biblioteca, chamada no bloco de execução direta, não criada aqui.

### 1.3.3 Arquivo alterado: entrada do servidor

[`ai/server.py`](../ai/server.py) foi adaptado ao novo protocolo nesta fase e depois
consolidado na etapa 2.2. **Na versão atual não declara funções próprias:** importa
`main` de `runner.py` e chama `main('infer')` quando executado diretamente.
O recebimento atual está no callback `handle(connection)` de `runner.run`, que
encaminha os dados a `TrainingSession.handle`. Não procurar o handler antigo
`receive_messages` neste arquivo: ele não é mais a implementação vigente.

## 2.1 Aprendizado DQN

**Criados:** `ai/replay_buffer.py`, `ai/agent.py`, `ai/test_agent.py`, `ai/requirements.txt`.
**Alterados:** `.gitignore` (artefatos locais) e este roteiro.

Transição `(estado, ação, recompensa, próximo estado, terminal, corte)`.
Alvo: `recompensa + gamma × max(Q_alvo(próximo_estado))` apenas quando não terminal.
Não remover bootstrap só porque houve corte externo de tempo.

**Funções centrais:** `ReplayBuffer.push/sample`, `DQNAgent.select_action/targets/learn`.
Seleção usa `no_grad`; aprendizado usa `backward` e `optimizer.step`. Rede-alvo sem
gradientes sincroniza a cada 200 atualizações. Warmup 256, lote 64, capacidade 20000,
gamma 0.99, Adam 0.001, epsilon 1.0 → 0.05 em 10000 decisões. São valores iniciais,
não hiperparâmetros já calibrados para o jogo. Sensores são copiados ao entrar no replay.

**Checkpoint:** `save` troca arquivo temporário atomicamente; `load` usa `weights_only=True`,
valida versão/arquitetura e restaura redes, Adam, configuração e contadores. Replay e estados
dos geradores aleatórios não são persistidos: retomada não reproduz trajetória bit a bit.

**Validação:** 13 testes Python passaram (8 de agente/replay e 5 de protocolo), incluindo
mudança real de pesos, sincronização da rede-alvo, warmup, preservação da avaliação,
round-trip de checkpoint e alvo numérico distinto para terminação versus corte.

Referências técnicas:

- [Tutorial DQN do PyTorch](https://docs.pytorch.org/tutorials/intermediate/reinforcement_q_learning.html).
- [Terminação e truncamento no Gymnasium](https://gymnasium.farama.org/tutorials/gymnasium_basics/handling_time_limits/).

### 2.1.1 Arquivo criado: memória de experiências

[`ai/replay_buffer.py`](../ai/replay_buffer.py) guarda experiências **em RAM**, não
em tabela de banco. Todas as funções de `ReplayBuffer` abaixo são novas:

| Método                       | Entrada → saída e motivo                                                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `__init__(capacity, seed=0)` | Cria fila de capacidade limitada e gerador aleatório próprio. Descarta automaticamente os itens mais antigos quando enche, evitando crescimento ilimitado.                          |
| `push(experience)`           | Recebe `Experience` e guarda uma cópia, incluindo as listas de sensores. Impede que alterações posteriores no estado reescrevam o passado usado para treinar.                       |
| `sample(size)`               | Devolve uma amostra aleatória sem repetição, rejeitando tamanho inválido. Mistura momentos diferentes da partida em vez de treinar somente com passos consecutivos muito parecidos. |
| `__len__()`                  | Devolve quantas experiências existem. Permite a `learn` verificar se já há dados suficientes para warmup e lote.                                                                    |

Quem preenche essa memória é `TrainingSession.handle`; quem sorteia o lote é
`DQNAgent.learn`. A memória não escolhe ações nem calcula recompensa.

### 2.1.2 Arquivo criado: agente e atualização dos pesos

[`ai/agent.py`](../ai/agent.py) coordena a rede, a exploração, o aprendizado e o
checkpoint. Todas as funções abaixo são novas.

| Função/método                               | Quem chama e por que existe                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DQNConfig.__post_init__()`                 | A dataclass chama depois de construir a configuração. Valida lote, capacidade, warmup, intervalo da rede-alvo, gamma, taxa de aprendizado e faixa de epsilon. Evita iniciar um treino com parâmetros incoerentes.                                                                                                                               |
| `DQNAgent.__init__(config=None)`            | Chamado por `runner.run` ou `load`. Cria rede principal, cópia alvo sem gradientes, Adam, Huber loss, replay e contadores. Centraliza todos os componentes que precisam permanecer consistentes entre si.                                                                                                                                       |
| Propriedade `epsilon`                       | Lida por `select_action` e pelas métricas. Calcula a probabilidade de exploração a partir do número de decisões, decaindo de 1.0 a 0.05. É acessada como `agent.epsilon`, sem parênteses.                                                                                                                                                       |
| `select_action(observation, explore=False)` | Chamado pela sessão. Recebe seis sensores e devolve ação inteira 0–5. Com exploração pode sortear; caso contrário escolhe `argmax` dos seis valores Q. Usa `no_grad`: decidir não exige construir o grafo do aprendizado.                                                                                                                       |
| `targets(rewards, next_states, terminated)` | Chamado por `learn`. Devolve os valores-alvo do lote usando a rede-alvo. Soma futuro descontado somente quando não houve destruição; corte por tempo não zera esse futuro. Usa `no_grad` para o alvo não ser otimizado junto da previsão.                                                                                                       |
| `learn()`                                   | Chamado pela sessão após inserir uma transição de treino. Antes do warmup devolve `None`; depois sorteia lote, compara Q da ação executada com o alvo, calcula loss, faz `backward`, limita gradientes e executa `optimizer.step`. Sincroniza a rede-alvo no intervalo configurado e devolve a loss numérica. **É aqui que os pesos aprendem.** |
| `save(path)`                                | Chamado pelo runner periodicamente e ao encerrar treino. Grava configuração, redes, Adam e contadores em arquivo temporário e faz substituição atômica. Reduz o risco de deixar um checkpoint parcialmente escrito.                                                                                                                             |
| `DQNAgent.load(path)`                       | Chamado pelo runner quando há `--checkpoint`. Lê um checkpoint confiável, confere versão/arquitetura e devolve agente restaurado. Evita aplicar pesos de um formato incompatível. Replay e estado aleatório não são restaurados.                                                                                                                |

`DQNConfig` tem construtor gerado pela dataclass; não há um `__init__` manual
nessa classe. A separação importante é: `select_action` decide, `targets` calcula
o objetivo numérico e `learn` efetivamente altera os parâmetros.

### 2.1.3 Arquivo criado: testes do agente e replay

[`ai/test_agent.py`](../ai/test_agent.py) contém **oito testes novos** e dois
auxiliares novos:

| Função/método                                                        | O que verifica e por que existe                                                                                                                                                                                                     |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transition(terminal=True, truncated=False)`                         | Fabrica experiência simples, permitindo testar memória/alvos sem depender do jogo.                                                                                                                                                  |
| `AgentTests.agent(**kwargs)`                                         | Fabrica agente com lote/warmup pequenos e sincronização rápida. Os testes conseguem provocar atualizações com poucos dados.                                                                                                         |
| `ReplayTests.test_capacity_sample_and_sensor_copy()`                 | Confirma capacidade limitada, cópia defensiva, amostragem e rejeição de lote maior que a memória.                                                                                                                                   |
| `AgentTests.test_terminal_removes_bootstrap_but_timeout_keeps_it()`  | Compara alvos numéricos conhecidos: terminal dá 4; não terminal, incluindo corte externo, dá 5 no exemplo. Protege a fórmula de aprendizado.                                                                                        |
| `test_warmup_does_not_update_weights()`                              | Confirma ausência de atualização quando faltam experiências.                                                                                                                                                                        |
| `test_learning_changes_policy_then_synchronizes_target()`            | Confirma alteração real da rede principal, atraso da rede-alvo e cópia no intervalo certo, sem gradientes na alvo.                                                                                                                  |
| `test_greedy_evaluation_does_not_change_epsilon_memory_or_weights()` | Verifica ação gulosa repetível, contador de decisões, memória e updates intactos. A comparação explícita de todos os pesos antes/depois também aparece no teste de sessão da etapa 3.1.                                             |
| `test_exploration_schedule_and_valid_actions()`                      | Confirma exploração, ações válidas e decaimento de epsilon até o piso.                                                                                                                                                              |
| `test_checkpoint_restores_weights_optimizer_and_counters()`          | Exercita salvar/carregar após uma atualização; confere pesos, ação e contadores restaurados, além de replay vazio. A restauração de Adam é feita por `load`; este teste não compara cada tensor interno do otimizador isoladamente. |
| `test_invalid_config_rejected()`                                     | Confirma rejeição de exemplos de configuração inválida antes de treinar.                                                                                                                                                            |

Os métodos sem prefixo de classe nas últimas linhas também são de `AgentTests`.

### 2.1.4 Arquivos de configuração criados/alterados

- Criado [`ai/requirements.txt`](../ai/requirements.txt): declara `torch` e
  `websockets`, usados para calcular a rede e transportar as mensagens. Não tem
  funções e não é um lockfile completo.
- Alterado [`.gitignore`](../.gitignore): ignora `ai/runs/` e `ai/checkpoints/`.
  Não tem funções; evita versionar pesos e resultados locais como se fossem código-fonte.

### 2.1.5 Arquivos existentes reutilizados, sem alteração

Estes arquivos **não foram criados nesta task**, mas são a base dos novos módulos:

| Arquivo                                   | Funções/estrutura e por que são reutilizadas                                                                                                                                                                                                       |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`ai/model.py`](../ai/model.py)           | `TankBrain.__init__()` monta as camadas 6→32→32→6 e ReLU. `TankBrain.forward(observation)` transforma sensores em seis valores Q; não escolhe ação e não ajusta pesos sozinho. O agente cria duas instâncias desse mesmo modelo, principal e alvo. |
| [`ai/experience.py`](../ai/experience.py) | `Experience` é a dataclass com estado, ação, recompensa, próximo estado, destruição e corte. Não há funções declaradas manualmente; o construtor é gerado. A sessão a preenche, o replay a armazena e `learn` a consome.                           |

## 2.2 Execução e persistência

**Criados:** `ai/session.py`, `ai/runner.py`, `ai/train.py`, `ai/test_session.py`.
**Alterados:** `ai/server.py` e este roteiro.

`TrainingSession.handle` une o resultado da ação anterior à observação guardada,
alimenta replay/otimizador apenas em modo treino e decide `action/reset/stop`.
`runner.run` limita episódios, aceita só um navegador, grava métricas JSONL por episódio,
salva checkpoint a cada cinco episódios e ao sair (inclusive interrupção), e escreve resumo.
Diretório de execução deve ser novo: evita sobrescrever experimentos anteriores.
O servidor encerra ao concluir; nenhuma reconexão automática transforma execução interrompida
em continuação silenciosa. Falha de mensagem/conexão sai com erro, mantendo dados completos.

`server.py` permanece como entrada de inferência, agora usando o mesmo protocolo da sessão.
`train.py` liga exploração e aprendizado. `--checkpoint` restaura pesos/Adam/contadores,
mas começa replay vazio e novas tentativas; não promete retomada exata de aleatoriedade.
O agente aguarda novo warmup da memória após carregar.

**Métricas:** `episodes.jsonl` contém política, retorno, passos, vitória/derrota/corte,
epsilon, loss média (vazia antes do warmup), contador de updates e ambiente.
`summary.json` agrega taxa de vitória, retorno/passos médios e `updates_during_run`.

**Validação:** testes de sessão confirmam que a experiência corresponde à ação enviada,
resultado terminal entra antes do reset e mensagens inválidas não entram na memória.
Treino real no Chrome: três episódios de quatro passos, 12 transições, nove updates,
checkpoint gravado. Episódios tão curtos só verificam a integração; todos tiveram retorno 0.

### 2.2.1 Arquivo criado: coordenação de uma sessão

[`ai/session.py`](../ai/session.py) liga resultados do jogo ao agente sem depender
do WebSocket. Isso permite testar o aprendizado enviando dicionários diretamente.
Todos os métodos de `TrainingSession` abaixo são novos:

| Método/propriedade                                      | Entrada → saída e motivo                                                                                                                                                                                                                                        |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `__init__(agent, mode, episodes, policy, seed, record)` | Recebe agente, modo, limites e callback de registro. Valida opções e inicia sequência, ação pendente, acumuladores e contadores. Mantém cada execução isolada.                                                                                                  |
| `active_policy`                                         | Propriedade que devolve `epsilon-greedy`, `random` ou `greedy`. No modo `compare`, muda de aleatória para gulosa depois de N episódios; centraliza a política para seleção e métricas concordarem.                                                              |
| `handle(message)`                                       | Recebe mensagem do jogo → devolve comando `action`, `reset` ou `stop`. Valida conteúdo/ordem, junta resultado com estado/ação pendentes, cria `Experience` e chama `learn` **só em treino**. Ao terminar episódio, registra métricas antes de resetar ou parar. |
| `summary()`                                             | Devolve resumo dos episódios completos por política: vitórias, derrotas, cortes, taxa de vitória e médias. Inclui updates totais e da execução atual; não conta um episódio interrompido como se estivesse completo.                                            |

O campo `pending` guarda **a observação em que a ação foi escolhida e a ação
enviada**. A observação seguinte só chega depois da simulação. Sem essa espera,
seria possível treinar associando uma recompensa à decisão errada.

O callback padrão de `record`, quando nenhum é fornecido, é uma lambda que não
faz nada. Não é uma segunda rotina de persistência: permite usar a sessão em testes.

### 2.2.2 Arquivo criado: execução, transporte e arquivos de saída

[`ai/runner.py`](../ai/runner.py) concentra a infraestrutura compartilhada pelos
três comandos Python. Todas as funções abaixo são novas:

| Função                                     | Quem chama e por que existe                                                                                                                                                                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parser(mode)`                             | Chamada por `main`. Devolve o parser dos argumentos: episódios, porta, seed, diretório, checkpoint, política, lote, warmup e timeouts. Evita opções diferentes para treino e avaliação sem necessidade.                                                                               |
| `async run(mode, args)`                    | Executada por `asyncio.run` em `main`. Valida argumentos, cria/carrega agente, exige diretório novo, monta sessão, abre servidor local, aguarda conclusão e devolve resumo. No bloco `finally`, salva checkpoint de treino e resumo mesmo em encerramentos que passem por esse bloco. |
| `record(row)` dentro de `run`              | A sessão chama ao concluir episódio. Acrescenta uma linha JSON em `episodes.jsonl`, imprime progresso e salva checkpoint a cada cinco episódios no modo treino. Mantém o cálculo das métricas separado de sua gravação.                                                               |
| `async handle(connection)` dentro de `run` | A biblioteca WebSocket chama para cada conexão. Aceita somente um cliente por execução; recebe JSON com timeout, chama `session.handle` e envia o comando de volta. Em falha registra erro, encerra a conexão e sinaliza o fim, sem inventar transições.                              |
| `main(mode)`                               | Chamada por `train.py`, `evaluate.py` ou `server.py`. Lê argumentos, inicia o loop assíncrono e trata interrupção/erro com mensagens em inglês. Mantém a lógica de terminal fora da sessão e do agente.                                                                               |

`record` e `handle` são funções locais de `run`, não métodos de `TrainingSession`.
Elas acessam a sessão, o agente e os caminhos preparados para aquela execução.
Uma terminação forçada do processo/sistema não garante execução de `finally`;
o checkpoint periódico reduz a perda, mas não elimina esse limite.

### 2.2.3 Arquivos de entrada: treino novo e servidor alterado

| Arquivo                           | Situação | Funções locais e motivo                                                                                                                                                                       |
| --------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`ai/train.py`](../ai/train.py)   | Criado   | Nenhuma função declarada. Importa `runner.main` e chama `main('train')` no bloco `if __name__ == '__main__'`. Dá um comando explícito que habilita exploração, replay e atualização de pesos. |
| [`ai/server.py`](../ai/server.py) | Alterado | Nenhuma função declarada na versão atual. Chama `main('infer')`. Preserva a entrada que já era usada para observar ações sem ativar aprendizado por engano.                                   |

Os arquivos são pequenos intencionalmente: a diferença está no modo passado ao
mesmo runner, não em três servidores quase iguais que precisariam ser mantidos juntos.

### 2.2.4 Arquivo criado: testes da sessão

[`ai/test_session.py`](../ai/test_session.py): todos os métodos são novos e pertencem
a `SessionTests`. Reutiliza também o auxiliar `message` de `test_protocol.py`.

| Método                                                      | O que verifica e por que existe                                                                                                                                                              |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent()`                                                   | Cria agente com lote/warmup 1 para observar uma atualização logo na primeira transição.                                                                                                      |
| `test_records_correct_transition_and_never_crosses_reset()` | Confirma ação/recompensa corretas na experiência, atualização no término, reset sem experiência artificial e `stop` ao alcançar o limite.                                                    |
| `test_compare_runs_random_then_greedy_without_learning()`   | Confirma ordem das políticas e preservação de pesos, replay, epsilon/decisões e updates durante avaliação. Sustenta também a etapa 3.1.                                                      |
| `test_bad_transport_message_does_not_create_experience()`   | Mensagem com identificador incorreto não entra na memória nem nas métricas de episódio. Evita aprender com corrupção de transporte.                                                          |
| `test_only_finite_completed_episodes_are_reported()`        | Confirma que episódio ainda em andamento não aparece nos agregados e não marca a execução como concluída. Não é um teste genérico de todos os valores NaN; essa validação está no protocolo. |

## 3.1 Avaliação

**Criado:** `ai/evaluate.py`.
**Reutilizados/alterados nesta entrega:** `ai/session.py`, `ai/runner.py`,
`ai/test_session.py`, `ai/server.py` e este roteiro.

`evaluate.py --policy compare` roda N episódios aleatórios e depois N gulosos no mesmo
cenário de spawn fixo, sem inserir replay, avançar epsilon ou atualizar parâmetros.
Política gulosa/comparação exige checkpoint; aleatória pode rodar sem ele.
O jogo precisa usar a mesma URL/configuração nos dois grupos. A seed controla Python,
não torna a física de browser determinística. Não há generalização para outros mapas implícita.

**Validação:** comparação real no Chrome com dois episódios por política, quatro passos
cada. Ambas tiveram retorno 0 (teste funcional curto), `updates_during_run = 0` e hash do
checkpoint preservado. Testes Python também comparam parâmetros antes/depois da avaliação.
O registro da verificação final e comandos estão na etapa 3.2.

### 3.1.1 Arquivo criado: comando de avaliação

[`ai/evaluate.py`](../ai/evaluate.py) **não declara funções próprias**. Importa
`runner.main` e chama `main('evaluate')` na execução direta. Existe para avaliar
um modelo sem depender de lembrar de desabilitar o aprendizado manualmente.

### 3.1.2 Arquivos compartilhados e funções usadas na avaliação

Não foi criada outra implementação de rede ou sessão para esta etapa. As opções
de avaliação foram entregues junto do runner/sessão da etapa 2.2:

| Arquivo compartilhado                         | Funções e responsabilidade nesta etapa                                                                                                                                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`ai/runner.py`](../ai/runner.py)             | `parser` oferece `--policy`; `run` exige checkpoint para avaliar política gulosa/comparação e só salva pesos em modo treino; `record` grava episódios das duas políticas; `handle` usa o mesmo transporte; `main` inicia o modo solicitado. |
| [`ai/session.py`](../ai/session.py)           | `active_policy` alterna os dois grupos; `handle` escolhe aleatório ou `select_action(..., explore=False)`, sem replay/`learn`; `summary` separa os indicadores por política para permitir comparação.                                       |
| [`ai/test_session.py`](../ai/test_session.py) | `test_compare_runs_random_then_greedy_without_learning` verifica que avaliar não modifica os pesos nem o estado de exploração/memória do agente.                                                                                            |
| [`ai/server.py`](../ai/server.py)             | Reutiliza `main('infer')` como caminho para observar uma rede, inclusive não treinada. Não substitui o comando de avaliação com checkpoint exigido.                                                                                         |

Assim a diferença entre treino e avaliação fica explícita no fluxo de execução,
e não apenas em um `torch.no_grad()` solto. `no_grad` por si só não escolhe modo,
não registra métricas e não impede outra parte do programa de chamar `learn`.

## 3.2 Validação e operação

**Criado:** `ai/browser_smoke.mjs` (navegador headless isolado, sem pacote npm adicional).
**Alterados:** `ai/test_model.py` (vira teste automatizado sem executar inferência ao importar),
`frontend/game/src/game/scenes/TrainingScene.ts` (identifica cenário e limite em `info`)
e este roteiro.

### 3.2.1 Arquivo criado: verificação integrada no navegador

[`ai/browser_smoke.mjs`](../ai/browser_smoke.mjs) abre Chrome/Chromium isolado e
verifica a comunicação real com Vite e Python **já iniciados**. Não cria dados
falsos de treino, não substitui a física e não é um treinador alternativo.

| Função/callback novo                            | O que faz e por que existe                                                                                                                                                                      |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `delay(ms)`                                     | Devolve uma Promise resolvida após o intervalo. Permite aguardar a inicialização e consultar progresso sem bloquear o loop de eventos do Node.                                                  |
| `command(method, params={})`                    | Envia comando pelo protocolo de depuração do Chrome e devolve Promise da resposta. Correlaciona identificadores e aplica timeout de 10 s para a automação não ficar presa a um comando perdido. |
| Callback `browser.on('error', ...)`             | Guarda falha ao iniciar o processo para que o laço de espera reporte o erro real, em vez de aguardar um navegador que não abriu.                                                                |
| Callback `socket.onmessage`                     | Resolve/rejeita comandos pendentes e acumula exceções do JavaScript do jogo. Permite reprovar o smoke mesmo que parte das mensagens continue circulando após um erro.                           |
| Construtor da subclasse de `WebSocket` injetada | Dentro da página, identifica a conexão da IA na porta 8765 e registra suas mensagens recebidas. Instrumenta o teste sem alterar os arquivos de produção.                                        |
| `send(data)` da subclasse injetada              | Registra mensagens enviadas pela conexão da IA e delega ao `send` original. Permite conferir sensores, resets e sequência sem impedir o tráfego real.                                           |
| Callback `message` injetado                     | Acrescenta as respostas Python ao registro do smoke. Permite detectar `stop` e conferir que a execução realmente concluiu.                                                                      |

O restante é um **script no nível superior do módulo**, não uma função `runSmoke`
declarada: cria perfil temporário, inicia navegador, conecta a depuração, injeta
instrumentação e navega para a URL. Depois aguarda `stop`, exige sensores finitos,
reset sem recompensa e `requestId` sequencial, e imprime resultado JSON. O bloco
`finally` fecha conexão de IA/depuração e encerra o processo de navegador que criou.
Os callbacks de Promise e de filtros (`some`, `every`, `filter`) são auxiliares
locais dessa verificação, não novas APIs do sistema de IA.

### 3.2.2 Arquivo alterado: testes do modelo

[`ai/test_model.py`](../ai/test_model.py) deixou de ser um script que imprimia
inferência aleatória ao importar e passou a declarar a classe `ModelTests`.

| Método novo                                                 | Por que existe                                                                                                                                                                           |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test_six_sensors_produce_six_finite_action_values()`       | Confirma seis saídas finitas para seis entradas, índice de ação válido e 1478 parâmetros treináveis. Detecta mudanças acidentais na arquitetura do contrato atual.                       |
| `test_output_is_linear_and_can_represent_negative_values()` | Zera parâmetros e fixa bias de saída negativo para verificar que o resultado continua negativo. Evita colocar ReLU na saída por engano e impedir a representação de valores Q negativos. |

`unittest.main()` apenas inicia os testes quando o arquivo é executado diretamente;
é da biblioteca. Os testes usam `TankBrain` existente, sem mudar sua arquitetura.

### 3.2.3 Arquivo alterado: identificação do ambiente nos resultados

[`frontend/game/src/game/scenes/TrainingScene.ts`](../frontend/game/src/game/scenes/TrainingScene.ts)
recebeu nesta etapa um complemento em `makeResult()`, criado na etapa 1.2:
os campos `info.scenario = 'static-blue-red-v1'` e `info.maxSteps` identificam
o cenário e o limite usados. **Nenhuma função adicional foi criada nessa revisão.**

Isso existe para o `record` do runner guardar a configuração junto das métricas
do episódio. Sem essa informação, duas execuções com duração diferente poderiam
parecer comparáveis. `info` é diagnóstico; a recompensa vem de `reward` e o término
das flags, não desses dois campos.

Este documento também foi atualizado com comandos, evidências e limitações.
Os demais arquivos de teste detalhados nas etapas anteriores foram executados
novamente no fechamento da implementação; isso não os torna arquivos criados na 3.2.

### 3.2.4 Fluxo completo para leitura do código

1. `TrainingScene.create` monta arena, grupos, tanques e colisores; ao fim do CREATE conecta.
2. `sendResult('reset', ...)` envia observação limpa e fica pausada.
3. `TrainingSession.handle` valida sequência, seleciona ação e guarda estado/ação pendentes.
4. `receiveCommand` aceita apenas resposta com o identificador atual, retoma e aplica ação.
5. `update` mantém movimento/giro; tiro é único na decisão. O timer fecha a janela.
6. `finishAction/publishStep` espera a física finalizar, incrementa passo e envia `StepResult`.
7. Python combina resultado com estado/ação anteriores, insere experiência e chama `learn`
   (somente no modo treino e depois do warmup).
8. Se terminou: registra métricas, responde `reset` ou `stop`. Caso contrário, próxima ação.
9. `resetEpisode` destrói tiros/tanques e recria munição/posições, mantendo mapa, colliders e socket.

### 3.2.5 Preparar ambiente e executar

Todos os comandos abaixo partem da raiz do repositório. Python 3.12 e Node 22+.
Use a `.venv` do projeto. Para instalar em um ambiente novo:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
.venv/bin/python -m pip install -r ai/requirements.txt
```

O arquivo de dependências aceita faixas compatíveis; não é um lockfile integral.
Ambiente verificado: PyTorch 2.15.0+cpu e websockets 17.4. GPU não é necessária.
Use o Yarn do repositório: o `yarn` global desta máquina pode ser um programa Python
diferente do gerenciador Node.

**Terminal 1 — Vite (sem precisar subir API ou banco):**

```bash
./node_modules/.bin/yarn --cwd frontend/game dev-nolog --host 127.0.0.1 --port 5178 --strictPort
```

**Terminal 2 — treinamento:**

```bash
.venv/bin/python ai/train.py --episodes 100 --run-dir ai/runs/first-training
```

Abrir `http://127.0.0.1:5178/?training=1` no navegador. O servidor usa somente
`127.0.0.1:8765`; não iniciar treino e avaliação simultaneamente na mesma porta.
Manter a aba visível para evitar throttling do navegador. Sem `training=1` o jogo normal
é preservado. O servidor aguarda conexão por 120 s e mensagens por 60 s; o navegador
aguarda resposta por 5 s. Todos são limites de transporte, não recompensas negativas.

Saídas: `ai/runs/first-training/episodes.jsonl`, `summary.json`, `checkpoint.pt`.
Use outro diretório em cada execução. Para interromper: Ctrl+C no Python; para nova
execução reinicie servidor e recarregue a página. Se a conexão falhar, a cena para.

**Retomar pesos (nova memória e novas tentativas):**

```bash
.venv/bin/python ai/train.py --checkpoint ai/runs/first-training/checkpoint.pt --episodes 100 --run-dir ai/runs/continued-training
```

`--checkpoint` usa a configuração salva, inclusive lote/warmup/seed. Alterações desses
argumentos não substituem a configuração do checkpoint. Seed da sessão aleatória da
avaliação é independente, definida por `--seed`.

**Comparar política aleatória com o checkpoint, sem treinar:**

```bash
.venv/bin/python ai/evaluate.py --checkpoint ai/runs/first-training/checkpoint.pt --policy compare --episodes 20 --run-dir ai/runs/first-evaluation
```

Recarregar a mesma URL do jogo. Executa 20 episódios aleatórios e 20 gulosos.
`--policy greedy` avalia só o modelo; `--policy random` dispensa checkpoint.
`summary.json` deve informar `updates_during_run: 0`. Não comparar corridas com
valores diferentes de `episodeSteps` como se fossem o mesmo ambiente.

Para apenas observar a rede sem aprendizado:

```bash
.venv/bin/python ai/server.py --checkpoint ai/runs/first-training/checkpoint.pt --episodes 10
```

Sem checkpoint, `server.py` usa pesos iniciais não treinados. Não é uma IA pronta.

### 3.2.6 Testes e reprodução do smoke

```bash
.venv/bin/python -m unittest discover -s ai -p 'test_*.py' -v
./node_modules/.bin/yarn --cwd frontend/game test
./node_modules/.bin/yarn --cwd frontend/game typecheck
```

Smoke curto para integração (Vite já iniciado e diretório de saída ainda inexistente):

```bash
.venv/bin/python ai/train.py --episodes 3 --batch-size 4 --learning-starts 4 --run-dir ai/runs/smoke-train
```

Em outro terminal:

```bash
node ai/browser_smoke.mjs 'http://127.0.0.1:5178/?training=1&episodeSteps=4'
```

Requer Chrome/Chromium instalado; `BROWSER_BIN` pode selecionar o executável.
`CHROME_NO_SANDBOX=1` é opção **somente** para ambiente de teste isolado que exija isso,
não uma recomendação para navegar normalmente. O smoke usa perfil temporário separado,
intercepta só mensagens da IA e encerra seu próprio navegador. Aguarda `stop` por até 60 s;
foi feito para execuções curtas, não para acompanhar os 100 episódios padrão.

### 3.2.7 Evidências obtidas em 18/12/2026

| Verificação                                          | Resultado                                                                             | Interpretação                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Treino no Chrome, 3 episódios × 4 passos             | 12 transições, 9 updates, 3 cortes, retorno 0                                         | Atualização e reset funcionam; não demonstra desempenho aprendido.          |
| Avaliação do checkpoint, 2 aleatórios + 2 gulosos    | 16 passos, 4 cortes, 0 updates adicionais                                             | Avaliação não treina.                                                       |
| Hash do checkpoint antes/depois da avaliação         | SHA-256 `0f799f09c4807af905df4c0d5c9ace358e85c81f379d860b4e64105e387ebf0e` preservado | Arquivo de entrada não foi modificado.                                      |
| Fixture determinística que sempre atira, 2 episódios | 2 vitórias, +50 cada, 39 passos no total, sem exceções                                | Tiro, recompensa terminal e reset funcionam; fixture **não foi aprendida**. |
| Python                                               | 19 testes automatizados                                                               | Modelo, replay, DQN, protocolo e sessão.                                    |
| Jogo                                                 | 103 testes automatizados                                                              | Inclui episódios e regressão do listener de projétil.                       |

Também passaram TypeScript dos dois frontends, ESLint dos arquivos TypeScript alterados,
Prettier, verificação de whitespace e build de produção do jogo. Backend C# não foi alterado;
não foram executadas migrations nem iniciados banco/API. Os processos temporários de teste
foram encerrados. Nenhum push foi feito.

Os artefatos de verificação ficam em `ai/runs/verification-*-20261218`, ignorados pelo Git.
Eles não são entregues como um modelo treinado de produção. Loss menor não basta:
acompanhar principalmente retorno/vitórias contra a referência aleatória em corridas maiores.

### 3.2.8 Limitações no fechamento inicial (antes dos experimentos da etapa 4)

- Não foi feito treino longo nem demonstrada superioridade sobre política aleatória.
- Alvo parado e spawn azul/vermelho fixo: memorizar esse duelo não é generalizar para
  quatro posições, mapas com obstáculos ou adversário móvel.
- Seis sensores não informam tiros em voo, distância às paredes ou progresso da recarga;
  o agente observa apenas parte do estado real. Experimentos mais complexos exigem sensores novos
  e um novo modelo/checkpoint compatível, não reutilização cega dos pesos atuais.
- Recompensa esparsa: vários episódios podem não gerar acerto. Não confundir ausência
  de vitórias iniciais com bug; verificar tempo de episódio, exploração e métricas.
- Simulação roda no browser, em tempo aproximadamente real; janelas são arredondadas a frames,
  e a física não é determinística. Não há aceleração headless massiva nem self-play.
- Corte de tempo externo permite bootstrap; destruição não. Derrota é testada, mas
  inimigo parado não atira. Recompensas de óleo/barris/interceptação ficaram fora deste MVP.
- Checkpoint não inclui replay/estado aleatório, portanto não é uma retomada exata.
- WebSocket é ferramenta **local** sem autenticação para desenvolvimento. Não expor a porta
  publicamente. Implantação online/ONNX/multiplayer não faz parte deste ciclo de treino.

## 4. Treinamento acompanhado e diário de experimentos

Esta etapa foi solicitada depois da implementação: executar o treino, adaptar
problemas encontrados e deixar material para revisão posterior. Os resultados
da etapa 3.2 são históricos; não devem ser confundidos com as novas medições abaixo.

### 4.1 Escopo e critério de conclusão

- Treinar o duelo atual: azul contra vermelho parado, mesmos sensores e recompensa
  esparsa de vitória +50. Não alterar a recompensa para maquiar uma taxa de vitória baixa.
- Medir antes/depois com política aleatória e rede gulosa. Almejar pelo menos 90%
  de vitórias em 30 episódios de avaliação neste cenário; isso não prova generalização.
- Fazer experimentos limitados, salvar pesos/métricas e verificar a rede também
  no modo normal. Se o critério não for alcançado, registrar como inconclusivo,
  preservando um resultado reproduzível em vez de prometer treinamento garantido.
- Não publicar, subir banco/API ou alterar o multiplayer.

### 4.2 Aceleração opcional e ferramentas de acompanhamento

**Problema observado:** 100 episódios de 300 decisões com janelas de 100 ms
podem consumir cerca de 50 minutos de simulação, sem contar transporte. A rede
é pequena; esperar renderização seria o principal custo evitável.

**Alterado:** [`frontend/game/src/game/scenes/TrainingScene.ts`](../frontend/game/src/game/scenes/TrainingScene.ts).
O parâmetro explícito `trainingFast=1`, usado junto de `training=1`, liga uma
execução por frames simulados. Não muda o comportamento do jogo normal.

| Função                       | Alteração e por que existe                                                                                                                                                                                                                                      |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create()`                   | Lê a opção de aceleração separadamente do limite do episódio. Permite comparar modos sem mudar o código ou o checkpoint.                                                                                                                                        |
| `connectToPython()`          | Somente no modo acelerado, para o loop automático e configura `tweens.getDelta` para 1000/60 ms. Recarga/tweens precisam acompanhar o tempo simulado, não o relógio da parede.                                                                                  |
| `receiveCommand()`           | No modo normal mantém o desconto da espera nos tweens; no acelerado chama `advanceSimulation` depois de agendar o timer. A ação ainda é escolhida por Python antes de simular.                                                                                  |
| `advanceSimulation()` — nova | Executa `game.headlessStep` com delta de 1000/60 ms até publicar o resultado. Mantém física, timers e `POST_UPDATE` do Phaser; não teletransporta o tanque nem calcula uma física alternativa. Aborta após 20 frames se o timer falhar, evitando loop infinito. |
| `makeResult()`               | Acrescenta `info.simulationMode`: `fixed-60hz` ou `realtime`. Os dois modos têm arredondamento de janela a frames e não são alegados como equivalentes bit a bit.                                                                                               |
| `update()`                   | Apenas corrigido comentário antigo que citava `receiveAction`; o nome vigente é `receiveCommand`.                                                                                                                                                               |

**Alterado:** [`frontend/game/src/game/scenes/TrainingScene.test.ts`](../frontend/game/src/game/scenes/TrainingScene.test.ts).
`setup` agora fornece mock do loop do jogo. Três callbacks de teste novos verificam
avanço por frames/relógio de tween, aborto por orçamento de frames e preservação
do modo normal. A primeira tentativa de mock do teste falhou porque bloqueava
`CREATE` antes de existir socket; foi corrigida montando o mock em `setup`.
Isso foi um erro do teste novo, não evidência de uma falha no treino do jogo.

**Alterado:** [`ai/browser_smoke.mjs`](../ai/browser_smoke.mjs).
O script aceita `AI_MAX_SECONDS` positivo (padrão 60) para acompanhar execuções
maiores, continua com prazo finito e só consulta um indicador de conclusão durante
a execução. O histórico completo é transferido uma vez ao final, evitando custo
crescente a cada consulta. `command`/`delay` e a instrumentação continuam os mesmos;
não foram criadas novas funções públicas.

Primeiro teste integrado acelerado: 3 episódios de 4 passos, 12 transições,
9 atualizações, nenhum erro no navegador e reset limpo. Serve apenas para validar
integração, não desempenho aprendido. Artefatos em
`ai/runs/overnight-fast-check-20261218/` (ignorados pelo Git).

### 4.3 Experimentos e resultados

#### 4.3.1 Referência antes do treino

Artefatos: `ai/runs/overnight-initial-20261218/checkpoint.pt` (agente novo, seed 42)
e `ai/runs/overnight-baseline-20261218/`. URL com `trainingFast=1`, limite 300,
sem variação de ângulo. Avaliação: 30 episódios aleatórios seguidos de 30 gulosos.

| Política                 | Vitórias      | Retorno médio | Passos médios | Updates |
| ------------------------ | ------------- | ------------- | ------------- | ------- |
| Aleatória                | 23/30 (76,7%) | 38,33         | 99,3          | 0       |
| Rede inicial, sem treino | 30/30 (100%)  | 50            | 22            | 0       |

**Interpretação:** a rede inicial escolhe ação 5 no estado inicial. Como o canhão
já aponta para o inimigo, ela vence sem aprender a mirar. O critério de 90% é
insuficiente nesse cenário, pois já foi atingido antes do treino. Não atribuir
essas vitórias à otimização dos pesos. Decisão: manter esse teste como referência
e acrescentar variação controlada da orientação inicial, sem mover o alvo nem
adicionar recompensas artificiais.

#### 4.3.2 Primeiro treino: cenário alinhado original

Diretório: `ai/runs/overnight-train-v1-20261218/`. Agente novo, seed 42,
configuração DQN padrão, 500 episódios, limite 300, modo acelerado, ângulo fixo.

- 500 episódios concluídos: 466 vitórias e 34 cortes; retorno médio 46,6.
- 27.118 transições e 26.863 atualizações; média 54,236 passos por episódio.
- Checkpoint final em `checkpoint.pt`; smoke terminou com `stop`, sem exceções.

**Interpretação:** a rotina completa aprende numericamente e persiste o estado,
mas não demonstra melhoria de desempenho sobre a rede inicial que já fazia
100% nesse cenário. A taxa do treino inclui decisões aleatórias por epsilon;
não deve ser comparada como se fosse uma avaliação gulosa sem exploração.

#### 4.3.3 Referência com orientação inicial variada

Diretório: `ai/runs/overnight-initial-angles90-20261218/`. Mesmo checkpoint inicial,
30 episódios gulosos, amplitude ±90°, seed de cenário 2026, limite 300 e modo
acelerado. Resultado: **0/30 vitórias**, retorno médio 0, 300 passos médios e zero
updates. Isso mostra que o 100% da referência alinhada não se transfere para a
tarefa de corrigir a mira. Há espaço real para aprendizado nessa nova referência.

O treino seguinte usa agente novo (não o checkpoint alinhado), seed da rede e
cenário 42, amplitude ±90°, learning rate 0.0003 e epsilon decaindo em 50.000
decisões. A redução da taxa e a exploração mais longa são hipóteses experimentais,
não valores apresentados como ótimos. A avaliação posterior usará seed 2026,
não a sequência de orientações usada no treino.

#### 4.3.4 Verificação física entre modos

Arquivo: `ai/runs/overnight-environment-check-20261218.json`. A fixture de 75
ações passou nos dois modos, sem exceção e com reset limpo. Nos dois, a munição
entrou em recarga no passo 15 e o movimento inicial mudou `dy` em 0,009375.
A recarga ficou pronta no passo 59 em tempo real e no 65 no modo de 60 Hz fixos.

**Por que não são o mesmo passo?** A janela de 100 ms é encerrada num frame;
o tempo real pode acumular mais de 100 ms por decisão. Já os frames sintéticos
repetem um delta fixo. A recarga acompanha o relógio de simulação nos dois casos,
mas o número de decisões até completar 5 s pode mudar. Isso é uma limitação de
transferência entre modos, não uma promessa de equivalência determinística.
É por isso que o modelo final também precisa ser avaliado em tempo real.

#### 4.3.5 Treino com orientação variada: corrida principal concluída

Diretório: `ai/runs/overnight-train-angles90-20261218/`. Comando efetivamente usado:

```bash
.venv/bin/python ai/run_experiment.py train --episodes 1500 --angle-range 90 --scenario-seed 42 --learning-rate 0.0003 --epsilon-decay-steps 50000 --run-dir ai/runs/overnight-train-angles90-20261218
```

Concluiu os 1.500 episódios dentro do prazo padrão de 900 s: 678,45 s reais,
incluindo inicialização. Foram 150.626 transições, 150.371 updates, 1.369 vitórias
e 131 cortes. Retorno médio 45,6333 e 100,4173 passos médios. Replay final limitado
a 20.000 experiências. Nenhuma exceção de navegador/protocolo e `complete: true`.

Curva extraída do JSONL, sem selecionar somente os melhores episódios:

| Bloco de episódios | Vitórias | Retorno médio | Passos médios |
| ------------------ | -------- | ------------- | ------------- |
| 1–100              | 13/100   | 6,5           | 283,88        |
| 101–200            | 59/100   | 29,5          | 207,17        |
| 201–300            | 99/100   | 49,5          | 103,55        |
| 501–600            | 100/100  | 50            | 66,62         |
| 1001–1100          | 100/100  | 50            | 76,87         |
| 1401–1500          | 100/100  | 50            | 68,71         |

Os blocos intermediários foram escolhidos como pontos de acompanhamento, não
formam uma enumeração de todos os 1.500 episódios; a taxa global permanece 91,27%.
A loss média do primeiro bloco foi 0,01918 e do último 0,19947: **loss maior não
significa automaticamente política pior**. O DQN muda os alvos e a distribuição
de experiências durante o treino; retorno, vitória e avaliação congelada são os
indicadores usados aqui para desempenho, não uma exigência de loss sempre cair.

Checkpoint principal: `ai/runs/overnight-train-angles90-20261218/checkpoint.pt`.
Uma cópia intermediária do episódio 1110 está em
`ai/runs/overnight-midpoint-angles90-20261218/checkpoint.pt`, com 120.530 updates;
foi backup de segurança, não modelo selecionado por vencer a avaliação.
O modelo entregue é o checkpoint **final** da corrida de 1.500 episódios.

#### 4.3.6 Avaliação congelada e referência aleatória pareada

Todos usam limite de 300 passos, spawn azul/vermelho fixo e alvo parado.
As três primeiras linhas usam a mesma amplitude ±90° e seed de cenário 2026:
portanto percorrem as mesmas 30 orientações iniciais, diferentes das usadas no
treino (seed 42). Nenhuma execução de avaliação chamou `learn`.

| Execução                            | Vitórias       | Retorno médio | Passos médios | Updates na avaliação |
| ----------------------------------- | -------------- | ------------- | ------------- | -------------------- |
| Rede inicial, ±90°                  | 0/30 (0%)      | 0             | 300           | 0                    |
| Aleatória, ±90°                     | 2/30 (6,67%)   | 3,3333        | 282,6667      | 0                    |
| Rede treinada, ±90°                 | 30/30 (100%)   | 50            | 61,4333       | 0                    |
| Rede treinada, teste ampliado ±180° | 29/30 (96,67%) | 48,3333       | 73,3333       | 0                    |

Diretórios adicionais: `overnight-eval-random90-20261218`,
`overnight-eval-final90-20261218` e `overnight-eval-final180-20261218`, sob `ai/runs/`.
No teste ±180° houve um corte por limite, não erro de transporte. Ele amplia a
distribuição de ângulos além da usada no treino; não muda posição/mapa/alvo.
Não se afirma que 30 tentativas provam sucesso em toda orientação possível.

**Conclusão desta comparação:** há melhoria mensurável no cenário de corrigir
a mira, diferentemente do caso alinhado em que a rede inicial já ganhava.
Não foram escolhidos novos hiperparâmetros nem treinado de novo sobre os
resultados dessas avaliações finais para fazer a tabela parecer melhor.

#### 4.3.7 Execução em tempo real e exemplo concreto de decisão

Diretório: `ai/runs/overnight-eval-realtime90-20261218/`. Dez episódios sem
`trainingFast`, amplitude ±90°, seed de cenário 2026 e checkpoint final.
Resultado: **9/10 vitórias**, um corte, retorno médio 45, 81,1 passos médios,
91,81 s reais, zero updates e nenhum erro de protocolo/navegador.
O episódio 5 não venceu dentro de 300 passos. Essa falha permanece na amostra.

Trace completo: `ai/runs/overnight-realtime-trace-20261218.json`, com arrays
`sent` e `received`. O `requestId` liga cada observação ao comando que Python
escolheu a partir dela. Um comando de ação produz o resultado do **passo seguinte**.

Exemplo **real**, episódio 1 desse trace, com ângulos arredondados:

| Observação no passo | Ângulo do corpo | Delta para mirar | Próxima ação escolhida          |
| ------------------- | --------------- | ---------------- | ------------------------------- |
| 0                   | -86,2°          | +86,2°           | 4: girar à direita              |
| 1                   | -72,2°          | +72,2°           | 4: continuar corrigindo         |
| 4                   | -30,2°          | +30,2°           | 1: avançar                      |
| 9                   | -30,2°          | +33,2°           | 4: corrigir novamente           |
| 57                  | +25,8°          | +3,9°            | 5: atirar                       |
| 58                  | +25,8°          | +3,9°            | 5: atirar novamente             |
| 59                  | +25,8°          | +3,9°            | Resultado terminal: vitória +50 |

Nesse episódio foram 48 ações de avanço, 9 de giro à direita e 2 tiros. A rede
aprendeu uma estratégia de aproximar e corrigir antes de atirar, não necessariamente
ficar parada e acertar de longe. Essa descrição vem desse episódio observado;
não é uma regra de combate adicionada ao código nem uma explicação de cada neurônio.

No episódio 5, o trace mostra 157 avanços, 114 rés, 4 giros e 25 comandos de tiro.
Ao final alternava frente/ré, com canhão próximo de 0°, pequeno deslocamento lateral
e recarga ativa, até o limite. Isso evidencia uma limitação da política, não uma
exceção de transporte. A granularidade do giro e as diferenças de frames são
hipóteses relevantes para investigar; não foi demonstrada uma causa única.
Não foi inserido um bot de regras para disfarçar o episódio que não venceu.

SHA-256 do checkpoint antes e depois de todas as avaliações finais:
`26186426d10b7fc08ef53e1764aaa2142c11dcc87cf41aecec7c15fd82b5da5d`.
Permaneceu igual. As métricas mantêm 150.371 updates históricos e
`updates_during_run: 0`; o total histórico não significa que a avaliação treinou.

### 4.4 Adaptação do cenário: aprender a corrigir a mira

**Alterado:** [`frontend/game/src/game/scenes/TrainingScene.ts`](../frontend/game/src/game/scenes/TrainingScene.ts).
`create` valida `trainingAngleRange` de 0 a 180 graus e `trainingSeed` inteiro
sem sinal de 32 bits. `createTanks` acrescenta um deslocamento pseudoaleatório
à orientação inicial do agente, no intervalo `[-range, +range]`. Um gerador
local simples repete a sequência com a mesma seed, sem alterar `Math.random`.
Os pontos de spawn, alvo parado, sensores, ações e arquitetura continuam iguais.
`makeResult` registra a amplitude em `info.angleRange`. Nenhum método novo foi
necessário; são extensões dos três métodos existentes.

O estado interno do gerador é separado da seed inicial, também registrada em
`info.scenarioSeed`, para os arquivos de métricas conservarem a configuração
original em vez de somente um estado aleatório já avançado.

Sem esses parâmetros, a configuração original permanece inalterada. Treino e
avaliação podem usar amplitudes iguais com seeds de cenário diferentes. Isso
testa novas orientações, **não** generalização para novos mapas ou posições.

**Alterado:** [`frontend/game/src/game/scenes/TrainingScene.test.ts`](../frontend/game/src/game/scenes/TrainingScene.test.ts).
Novos callbacks confirmam repetição da sequência por seed, variação entre
episódios e rejeição de quatro configurações inválidas.

**Criado:** [`ai/check_environment.py`](../ai/check_environment.py), fixture de
diagnóstico independente da rede. Não produz experiências para o treino:

| Função nova                                 | Por que existe                                                                                                                                                                                                                                                |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check_mode(accelerated)`                   | Inicia servidor temporário e smoke real, envia uma sequência finita: mover, girar para longe do alvo, atirar cinco vezes e esperar. Exige movimento, entrada/saída da recarga, sensores finitos e reset com munição pronta. Devolve medições do modo testado. |
| `handle(connection)` dentro de `check_mode` | Valida cada mensagem com o protocolo existente e responde com a próxima ação roteirizada, reset ou stop. Não usa `TankBrain`, replay ou `learn`: é controle experimental, não desempenho aprendido.                                                           |
| `main()` assíncrona                         | Executa a mesma verificação em tempo real e acelerado e imprime JSON comparativo. Ajuda a detectar se a aceleração mudou a recarga em vez de apenas reduzir o tempo de espera.                                                                                |

Com Vite ativo e porta 8765 livre: `.venv/bin/python ai/check_environment.py`.
Esse arquivo é um teste integrado executado explicitamente, não incluído na
descoberta automática `test_*.py`.

### 4.5 Metadados de execução e parâmetros ajustáveis

**Alterado:** [`ai/runner.py`](../ai/runner.py).
`parser` passa a aceitar `--learning-rate` e `--epsilon-decay-steps` para novos
agentes. `run` os encaminha a `DQNConfig` e acrescenta a `summary.json`:
configuração completa, instante inicial UTC, tempo real decorrido, decisões e
tamanho do replay. Isso permite distinguir uma execução curta de uma longa e
reproduzir os hiperparâmetros usados. Ao carregar checkpoint, continua valendo
a configuração salva, não uma troca silenciosa de hiperparâmetros por CLI.

**Criado:** [`ai/test_runner.py`](../ai/test_runner.py), classe `RunnerTests`:

| Método novo                                              | Por que existe                                                                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `test_training_hyperparameters_can_be_set_explicitly()`  | Verifica leitura dos dois novos parâmetros pela CLI.                                                                                       |
| `test_invalid_arguments_fail_before_starting_a_server()` | Rejeita episódios/porta/timeouts/política/checkpoint/hiperparâmetros inválidos antes de iniciar transporte ou criar diretório de execução. |

Para manter experimentos estáveis enquanto outros arquivos são documentados,
as corridas maiores usam o build de produção servido na porta 5179, sem HMR.
O Vite de desenvolvimento na 5178 é usado no diagnóstico. Não editar/recompilar
o bundle servido no meio de uma corrida; registrar os parâmetros da URL junto
do checkpoint para não misturar ambientes.

### 4.6 Iniciar uma corrida sem disputar a inicialização

**Problema encontrado:** no build de produção, o navegador carregou antes da
inicialização de PyTorch/servidor. A cena corretamente parou na falha de conexão,
mas o smoke ainda aguardava `stop`. Na primeira referência com ângulos variados,
recarregar a página depois de o servidor ficar pronto permitiu concluir os 30
episódios. O tempo total dessa corrida inclui a espera; não mede somente throughput.

**Criado:** [`ai/run_experiment.py`](../ai/run_experiment.py). Automatiza **uma**
corrida com prazo explícito; não é um serviço de treinamento infinito e não
substitui o runner nem o modelo. Vite/preview precisam estar iniciados.

| Função nova           | Por que existe                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parser()`            | Separa modo, checkpoint, hiperparâmetros, seed da rede e seed/amplitude do cenário, URL, limite de passos e prazo máximo. `--realtime` desliga a aceleração.                                                        |
| `wait_ready(process)` | Lê a saída de Python até a mensagem de servidor escutando. Evita um `sleep` arbitrário ou abrir a página antes da porta ficar pronta. EOF antes disso é erro.                                                       |
| `relay(process)`      | Continua transmitindo logs do servidor enquanto o navegador roda, evitando encher o pipe e mantendo progresso visível.                                                                                              |
| `run(args)`           | Inicia Python, espera readiness com limite de 120 s, abre smoke com a URL correta e exige sucesso dos dois processos. Ao falhar/interromper, envia SIGINT aos filhos e só força encerramento após prazo de limpeza. |

**Alterado:** [`ai/browser_smoke.mjs`](../ai/browser_smoke.mjs).
Callbacks novos para `SIGINT`/`SIGTERM` fecham a conexão de depuração e o navegador
filho antes de sair. Isso evita deixar Chrome órfão se o experimento for interrompido.

Opcionalmente, `AI_TRACE_PATH=ai/runs/nome-do-trace.json` grava as mensagens
completas do experimento ao concluir. O bloco de gravação fica no script principal,
sem nova função; usa criação exclusiva e falha se o arquivo já existir. Serve para
revisar ações/sensores concretos depois do treino, não para alimentar o replay
automaticamente. Evitar traces extensos quando somente o resumo for necessário.

**Criado:** [`ai/test_run_experiment.py`](../ai/test_run_experiment.py), classe
`ExperimentTests`. Seus métodos novos são:

- `test_parser_keeps_scenario_and_network_seeds_separate`: protege os dois tipos de seed.
- `test_waits_for_listening_message_after_startup_output`: confirma que mensagens de
  inicialização não são confundidas com servidor pronto.
- `test_server_exit_before_ready_is_an_error`: cobre falha antes de escutar.
- `test_invalid_timeout_fails_before_process_creation`: rejeita prazo inválido sem abrir processos.

Os callbacks assíncronos locais `check()` dos dois testes de readiness preparam
um `StreamReader` simulado. Não iniciam rede ou navegador nos testes unitários.

Exemplo de execução completa, a partir da raiz, com diretório ainda inexistente:

```bash
# Terminal 1: build estável, sem recarregar o treino por edição de arquivos.
./node_modules/.bin/yarn --cwd frontend/game build-nolog
cd frontend/game
./node_modules/.bin/vite preview --config vite/config.prod.mjs --host 127.0.0.1 --port 5179 --strictPort
```

```bash
# Terminal 2, raiz do repositório: Python e navegador são iniciados em ordem.
.venv/bin/python ai/run_experiment.py train --episodes 1500 --angle-range 90 --scenario-seed 42 --learning-rate 0.0003 --epsilon-decay-steps 50000 --timeout-seconds 900 --run-dir ai/runs/my-aim-training
```

Para avaliar sem aprender, trocar modo por `evaluate`, informar `--checkpoint`,
escolher `--policy greedy` ou `random` e usar outro diretório. Para uma comparação
pareada, executar cada política separadamente com a **mesma** `--scenario-seed`
e amplitude. O modo `compare` continua disponível, mas seus dois grupos percorrem
trechos consecutivos da sequência de ângulos, não os mesmos ângulos pareados.

### 4.7 Roteiro de estudo: o que revisar ao acordar

Não é necessário ler tudo de uma vez. Siga a ordem abaixo e tente responder a
pergunta de cada linha antes de ir para a próxima:

Antes, confira os **seis sensores na ordem real** de `Tank.getObservation`:

| Índice | Valor              | Como interpretar                                                                                                     |
| ------ | ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| 0      | `angle`            | Ângulo do corpo dividido por 180. É orientação, não distância.                                                       |
| 1      | `dx`               | `(inimigo.x - agente.x) / largura_do_mundo`; sinal indica o lado horizontal do inimigo.                              |
| 2      | `dy`               | `(inimigo.y - agente.y) / altura_do_mundo`; no canvas, Y aumenta para baixo.                                         |
| 3      | `canFire`          | 1 quando pode atirar, 0 durante recarga. Não informa a quantidade de munição restante.                               |
| 4      | `isSlow`           | 1 quando está lento; fica 0 neste cenário sem óleo.                                                                  |
| 5      | `deltaAngle / 180` | Diferença angular pelo caminho curto entre canhão e inimigo. Positivo pede correção à direita; negativo, à esquerda. |

As seis saídas correspondem a `0 = parado`, `1 = frente`, `2 = ré`,
`3 = esquerda`, `4 = direita`, `5 = tiro`. Os valores Q podem ser negativos;
o índice do maior é a ação gulosa. `reset` e `stop` são comandos da sessão,
**não** dois neurônios extras nem ações que a rede escolhe.

| Ordem | Arquivo/função                                                          | O que você deve conseguir explicar                                                                                                                 |
| ----- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `experience.py`: `Experience`; `contracts.ts`: `StepResult`             | Qual a diferença entre resultado de uma ação e experiência completa? O resultado não carrega sozinho o estado anterior e a ação enviada.           |
| 2     | `TrainingScene.receiveCommand`, `update`, `finishAction`, `publishStep` | Quem escolhe a ação, durante quanto tempo ela age e em que ponto os sensores seguintes são lidos? Por que o tiro não é repetido em todo frame?     |
| 3     | `TrainingScene.createCollisions`, `makeResult`, `resetEpisode`          | De onde vêm +50/-50? Por que guardar sensores antes de destruir? Por que reset não é uma experiência nova?                                         |
| 4     | `protocol.py`: `GameResult.parse`, `Sequence.accept`                    | Como impedir que mensagem inválida, duplicada ou de outro episódio contamine o aprendizado?                                                        |
| 5     | `session.py`: `TrainingSession.handle`                                  | Onde ficam estado/ação pendentes? Como são unidos à recompensa e ao próximo estado que chegam depois?                                              |
| 6     | `replay_buffer.py`: `push`, `sample`                                    | Por que copiar os sensores e sortear experiências antigas, em vez de aprender apenas com o último frame?                                           |
| 7     | `model.py`: `TankBrain.forward`; `agent.py`: `select_action`            | Por que a saída tem seis valores Q e não seis comandos? Como `argmax` transforma esses valores em um índice de ação?                               |
| 8     | `agent.py`: `targets`, `learn`                                          | Qual é o valor-alvo, o que a loss compara e em que linha os pesos mudam? Por que `no_grad` na decisão/alvo e não na previsão usada por `backward`? |
| 9     | `runner.py`: `record`, `run`; `run_experiment.py`: `run`                | Quem grava métricas/checkpoint, quem transporta mensagens e quem apenas inicia processos? Essas responsabilidades não pertencem ao neurônio.       |
| 10    | `summary.json` e `episodes.jsonl` de cada corrida                       | A taxa de vitória melhorou sobre a rede inicial e a política aleatória? A avaliação fez zero updates? O cenário e as seeds eram comparáveis?       |

Exemplo **didático**, não uma linha apresentada como medição real:

1. Python recebe observação `s`, escolhe ação 4 e guarda `(s, 4)` em `pending`.
2. O jogo gira, termina a janela e manda observação `s2`, recompensa 0 e sem término.
3. A sessão cria `Experience(s, 4, 0, s2, False, False)` e coloca no replay.
4. Depois do warmup, `learn` sorteia um lote, incluindo experiências anteriores.
5. Para cada item, compara `Q(s, ação_executada)` com
   `recompensa + gamma * max(Q_alvo(s2))`, retirando o futuro somente na destruição.
6. `loss.backward()` calcula os gradientes; `optimizer.step()` altera os pesos.
7. A próxima ação usa os pesos atuais, mas pode ser aleatória por exploração.

**Conceitos que não devem ser confundidos:** um episódio termina por vitória/corte;
uma atualização de pesos usa um lote e pode acontecer a cada passo; um checkpoint
é um arquivo de estado do agente; uma avaliação executa ações sem chamar `learn`.
Um treino que concluiu sem exceção pode produzir uma política ruim. Por isso as
medições de antes/depois fazem parte da entrega, não são um detalhe opcional.

### 4.8 Como observar o modelo entregue e conferir os resultados

Todos os caminhos abaixo partem da raiz. Primeiro iniciar Vite:

```bash
./node_modules/.bin/yarn --cwd frontend/game dev-nolog --host 127.0.0.1 --port 5178 --strictPort
```

Em outro terminal, carregar o checkpoint sem aprender:

```bash
.venv/bin/python ai/server.py --checkpoint ai/runs/overnight-train-angles90-20261218/checkpoint.pt --episodes 10
```

Esperar a mensagem `Waiting for the game` e abrir no navegador:
`http://127.0.0.1:5178/?training=1&trainingAngleRange=90&trainingSeed=2026`.
Não adicionar `trainingFast=1` para assistir: o modo acelerado foi usado em
automação, sem renderizar os frames intermediários. Manter a aba visível.
Para repetir, reiniciar Python e recarregar a página. Não abrir outro cliente
na mesma sessão. Esse comando **não** coloca o modelo no multiplayer.

Para reproduzir a avaliação pareada com preview na 5179 (seção 4.6):

```bash
.venv/bin/python ai/run_experiment.py evaluate --checkpoint ai/runs/overnight-train-angles90-20261218/checkpoint.pt --episodes 30 --angle-range 90 --scenario-seed 2026 --run-dir ai/runs/my-greedy-evaluation
.venv/bin/python ai/run_experiment.py evaluate --policy random --episodes 30 --angle-range 90 --scenario-seed 2026 --run-dir ai/runs/my-random-evaluation
```

Para repetir o teste em tempo real, acrescentar `--realtime`, reduzir para
`--episodes 10` e usar novo diretório; prazo de 600 s cobre episódios mais longos.
Não iniciar essas avaliações junto do servidor de observação: ambos usam a porta 8765.

| Artefato local                                     | Como usar na revisão                                                                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `overnight-train-angles90-20261218/episodes.jsonl` | Ler um episódio por linha: recompensa acumulada, duração, política, epsilon e loss. Comparar blocos, não apenas a primeira ou última tentativa. |
| `overnight-train-angles90-20261218/summary.json`   | Conferir configuração, tempo, 1.500 episódios, 150.626 decisões e 150.371 updates.                                                              |
| `overnight-train-angles90-20261218/checkpoint.pt`  | Pesos, rede-alvo, Adam e contadores. Usar `DQNAgent.load`/CLI, não tentar ler como texto.                                                       |
| `overnight-eval-*/summary.json`                    | Conferir vitórias, cortes e `updates_during_run: 0`. A configuração de rede não substitui os metadados do cenário em cada episódio.             |
| `overnight-realtime-trace-20261218.json`           | Relacionar sensores, ação e resultado por `requestId`; revisar especialmente episódios 1 e 5 descritos acima.                                   |
| `overnight-environment-check-20261218.json`        | Comparar movimento, recarga e reset dos dois modos, independentemente da rede.                                                                  |

Os nomes da tabela estão sob `ai/runs/`. Esses artefatos estão no workspace,
**ignorados pelo Git**: clonar a branch não baixa os pesos nem os logs. Copiar o
checkpoint e seu resumo para armazenamento próprio se precisar levá-los para
outra máquina; manter juntos configuração, cenário, métricas e pesos. Não carregar
checkpoints de terceiros sem confiança.

**Critério de fechamento:** treino finito concluído; avaliação em orientações
diferentes das usadas no treino acima de 90%; comparação inicial/aleatória;
execução real com falha explicitada; checkpoint preservado e material de revisão.
O próximo ciclo é outro experimento: outras posições, adversário móvel e depois
obstáculos/sensores/recompensas adicionais. Esses comportamentos não foram treinados
nem são garantidos pelo checkpoint entregue.

### 4.9 Validação final, limites e encerramento

- **25 testes Python** passaram: modelo, protocolo, replay/agente, sessão, CLI
  do runner e coordenação de experimentos.
- **111 testes do jogo**, TypeScript e ESLint dos arquivos TS alterados passaram.
  O build de produção foi executado e usado nas avaliações; não foi reconstruído
  durante as corridas. Prettier e verificação de whitespace passaram.
- A fixture real de movimento/recarga/reset passou nos dois modos. Os quatro
  resumos finais foram conferidos contra as contagens publicadas acima.
- A soma dos passos dos 1.500 episódios é 150.626, consistente com o contador
  de decisões. Checkpoint final tem 150.371 updates, descontado o warmup inicial.
- Foi verificado que os 30 estados do gerador de orientação com seed 2026 não
  aparecem nos 1.500 usados com seed 42. Isso sustenta a separação das orientações
  nessa avaliação; não equivale a testar mapas ou adversários diferentes.
- Foram usados **uma seed de rede** e poucos episódios de avaliação. Não foi
  feito estudo estatístico de variância entre múltiplos treinos independentes,
  nem calculada garantia de sucesso para toda situação futura.
- O caso real de corte e a diferença de recarga entre modos estão preservados.
  O próximo experimento de robustez deve estudar duração/frames das ações,
  repetição em outras seeds e observação parcial, sem substituir a rede por regras.
- As portas temporárias 5178/5179/8765 ficaram sem servidores após a entrega.
  Treinadores e navegadores de teste terminaram; nenhum processo foi deixado
  treinando silenciosamente. Backend/banco não foram alterados e nenhum push foi feito.

As skills de ambiente e `codebase-memory` orientaram a verificação local: o grafo
continuava sem cobertura atual desses módulos, portanto os nomes/responsabilidades
foram conferidos no código-fonte. O ambiente foi usado com corridas finitas,
processos identificados e artefatos separados de código versionado.

## Inventário consolidado desta task

**Criados:** `docs/AI_TRAINING_IMPLEMENTATION.md`, `ai/protocol.py`, `ai/test_protocol.py`,
`ai/replay_buffer.py`, `ai/agent.py`, `ai/test_agent.py`, `ai/requirements.txt`, `ai/session.py`,
`ai/runner.py`, `ai/train.py`, `ai/evaluate.py`, `ai/test_session.py`, `ai/browser_smoke.mjs`.

**Criados na etapa 4:** `ai/check_environment.py`, `ai/test_runner.py`,
`ai/run_experiment.py`, `ai/test_run_experiment.py`. Os pesos, JSONL, resumos e logs
de experimentos ficam em `ai/runs/`, ignorado pelo Git; não são arquivos-fonte novos.

**Alterados:** `.gitignore`, `ai/server.py`, `ai/test_model.py`,
`frontend/game/src/game/contracts.ts`, `frontend/game/src/game/scenes/TrainingScene.ts`,
`frontend/game/src/game/scenes/TrainingScene.test.ts`, `frontend/game/src/game/objects/Projectile.ts`,
`frontend/game/src/game/objects/Projectile.test.ts`.

`ai/model.py`, `ai/experience.py`, entradas do jogo, Tank e backend C# foram reutilizados
sem alteração nesta task. O detalhamento por etapa acima explica cada arquivo e sua validação.

## Registro de commits

- `88ebecc`: etapa 1.1 — roteiro e decisões iniciais.
- `b9455d5`: etapas 1.2/1.3 — episódios, recompensa, reset e protocolo.
- `ea3aacb`: etapa 2.1 — replay, DQN, checkpoints e testes.
- `3efd697`: etapas 2.2/3.1 — execução limitada, métricas e avaliação.
- `3125fe6`: etapa 3.2 — smoke reproduzível, teste do modelo e evidências.
  Os artefatos de execução permanecem locais e ignorados.
- Revisão documental posterior: detalhamento por etapa, arquivo e função, com
  distinção entre símbolos novos, alterados e reutilizados. Não modifica o código
  nem representa uma nova execução dos experimentos registrados acima.
- `ba0301e`: aceleração opcional com orçamento de frames e testes, início da etapa 4.
- `b424982`: orientações iniciais por seed, diagnóstico físico e metadados de execução.
- `43829da`: espera de readiness, comando de experimento limitado e testes da coordenação.
- `b79105b`: trace opcional de avaliação, referências iniciais e roteiro de estudo.
- Fechamento da etapa 4: resultados das corridas completas, comparação pareada,
  evidência em tempo real, instruções de uso e validação final neste documento.

## 5. Jogo completo — implementação, treino e validação

### 5.1 O que muda e o que significa “pronta”

O resultado da etapa 4 era específico: mirar e destruir um alvo imóvel. Nesta etapa
o ambiente reutiliza a física de `Game`, em vez de retirar suas dificuldades.
Os critérios de saída são: concluir partidas com 2–4 participantes nos quatro
spawns; comparar a rede congelada com referências aleatória e programada em seeds
separadas do treino; verificar sensores de óleo/projéteis/fechamento; testar
inferência real no navegador; integrar bots ao campeonato sem tirar o controle
humano e sem duas conexões controlarem o mesmo bot. Taxas de vitória serão
publicadas com denominador e adversário. Executar sem erro não basta.

**Mudança de abordagem, explícita:** o controlador final é uma MLP alimentada por
sensores e um planejador de rota. O planejador calcula um próximo ponto pelo mapa
atual; não escolhe ações do tanque. O treino usa demonstrações programadas como
aquecimento e rótulos auxiliares junto à perda DQN. Isso não é descoberta de toda
a estratégia do zero. Avaliação e inferência publicada não podem chamar o
demonstrador como fallback. Se o artefato não carregar, o bot deve parar com erro
em inglês, em vez de fingir que uma regra programada é uma rede treinada.

### 5.2 Arena compartilhada, sensores e músculos

| Arquivo                                               | Situação | Funções/símbolos e por que existem                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/game/src/game/scenes/Game.ts`               | Alterado | `constructor(key)` permite reutilizar a cena com outra chave. `createMap`, `createGroups`, `createManagers`, `createBarrels`, `createCollisions`, `collectSpawnPoints` e `ensureTank` ficam protegidos para a subclasse usar as mesmas regras. `onCombatEvent` e `onTankEliminated` são pontos de medição, chamados antes da destruição. `readCombatWorld` produz uma fotografia de tanques, velocidades, munição, projéteis, óleo, células e fechamento. `destroyBarrel` verifica a geração da arena antes de criar óleo atrasado, impedindo vazamento entre rounds. Flags de rede/apresentação removem dependências de SignalR/áudio apenas no treino.                  |
| `frontend/game/src/game/scenes/FullArenaScene.ts`     | Novo     | `create` valida parâmetros e monta o mundo herdado. `random` e `resetRound` sorteiam barris, participantes e agente de forma reproduzível, restaurando paredes e munição. `connect`, `send`, `receive`, `result` e o relógio acelerado implementam o protocolo de ações. `finishAction`/`publishStep` publicam depois da física. `update` mantém movimento, adversários e fechamento. `onCombatEvent` mede acerto/interceptação/barril; `onTankEliminated` captura estado terminal e vitória/derrota. `handleLocalMatchEnd` apresenta o vencedor no modo prática. `stop`/`disconnect` cancelam timers e socket. Adversários programados só pertencem ao treino/benchmark. |
| `frontend/game/src/game/ai/combat.ts`                 | Novo     | `COMBAT_SCHEMA` e `COMBAT_FEATURES` fixam o contrato versionado e a ordem das 36 entradas. `cellAt` consulta ocupação. `raycast` mede seis direções contra obstáculos atuais. `lineOfSight` distingue alvo visível de alvo atrás da parede. `waypoint` faz busca de custo mínimo, evita paredes duras/zona letal e penaliza óleo/blocos destrutíveis. `observeCombat` reúne geometria, munição, alvo mais próximo, projétil inimigo, óleo, caminho e zona segura; valida dimensão e finitude. `demonstrationAction` escolhe ações apenas para demonstrações e referência programada, nunca para substituir a política publicada.                                          |
| `frontend/game/src/game/ai/CombatMotor.ts`            | Novo     | `set` aplica rotação/tiro uma vez e guarda a ação. `update` sustenta somente frente/ré entre decisões e abandona objetos destruídos ou sem autoridade local. `clear` interrompe ações no reset/transferência. Janela de 50 ms; rotação de 6° (3° no óleo). Evita que diferenças na quantidade de frames mudem o giro aprendido.                                                                                                                                                                                                                                                                                                                                           |
| `frontend/game/src/game/objects/Tank.ts`              | Alterado | Controle padrão volta a `human`; `setControlMode` habilita `external` explicitamente. `update` não zera a velocidade externa nem lê o teclado para bots. `setLocallyControlled` transfere autoridade física e interrompe velocidade anterior. `getAmmoFraction`, `canShoot`, `getIsSlow` expõem sensores sem acessar campos privados. O antigo `aiControl` continua separado e não é o modelo publicado.                                                                                                                                                                                                                                                                  |
| `frontend/game/src/game/objects/AmmoGauge.ts`         | Alterado | `getAmmoFraction` expõe munição normalizada, sem acoplar o sensor aos detalhes do HUD.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `frontend/game/src/game/systems/SpeedSystem.ts`       | Alterado | `getOilPositions` expõe cópias das posições das poças ativas.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `frontend/game/src/game/managers/DeathWallManager.ts` | Alterado | `getStep` permite ao sensor conhecer o fechamento sem modificar suas regras.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `frontend/game/src/game/main.ts`                      | Alterado | `StartFullArenaGame` registra `FullArenaScene` com a configuração Phaser existente.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `frontend/game/src/main.ts`                           | Alterado | Roteamento por `fullTraining=1` ou `practice=1`; o cenário legado continua em `training=1`, e a partida normal mantém `Game`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `frontend/game/src/game/ai/combat.test.ts`            | Novo     | Testes de dimensão/finitude, raycast atualizado após destruição, rota ao redor de parede, tiros/zona segura e pulsos/sustentação do motor.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `frontend/game/src/game/objects/Tank.test.ts`         | Alterado | Seleção explícita do controlador programado no teste legado, sem presumir que todo tanque nasce como IA.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

As 36 entradas estão listadas no código em `COMBAT_FEATURES`. Ângulos usam seno e
cosseno para evitar a descontinuidade entre -180° e +180°. O tiro adversário é
descrito por posição e velocidade; o tanque não recebe conhecimento de tiros
futuros. Óleo usa sua posição atual; raycasts são recalculados depois de destruições.
`firePhase` distribui disparos no tempo, sem alterar recarga ou munição reais.

### 5.3 Treino com demonstrações e compatibilidade

| Arquivo                | Situação | Funções/símbolos e por que existem                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai/model.py`          | Alterado | `TankBrain.__init__` aceita tamanhos de entrada/camada oculta. Padrão antigo 6/32 preservado; combate usa 36/64, total de 6.918 parâmetros. `forward` mantém duas ReLU e saída linear de seis valores.                                                                                                                                                                                               |
| `ai/experience.py`     | Alterado | `Experience.teacher_action` guarda o rótulo opcional do demonstrador naquela observação, não a ação escolhida depois. Dataclass continua aceitando experiências antigas.                                                                                                                                                                                                                             |
| `ai/replay_buffer.py`  | Alterado | `ReplayBuffer.push` copia também o rótulo auxiliar para evitar perdê-lo na amostragem.                                                                                                                                                                                                                                                                                                               |
| `ai/protocol.py`       | Alterado | Validação de observação admite 6 ou 36 números finitos; a sessão confere qual dimensão está autorizada para o checkpoint.                                                                                                                                                                                                                                                                            |
| `ai/agent.py`          | Alterado | `DQNConfig` valida arquitetura, duração da demonstração e peso auxiliar. `DQNAgent` cria as redes corretas; `epsilon` só decai após o aquecimento. `learn` combina Huber TD e entropia cruzada dos rótulos disponíveis, usando o mesmo backward/Adam/clipping. `save`/`load` registram e conferem arquitetura, sem converter silenciosamente pesos antigos.                                          |
| `ai/session.py`        | Alterado | Valida `combat-v1` e `teacherAction`; guarda rótulo junto à ação pendente. Na fase inicial de treino executa o demonstrador; depois usa epsilon-greedy. Avaliação nunca usa o rótulo para agir. Classificação de vitória usa `info.outcome`, não o sinal da recompensa: é possível receber recompensas e perder. Contador de demonstrações/identificação da fase foi adicionado para novas corridas. |
| `ai/runner.py`         | Alterado | Parser/configuração expõem dimensão, camada oculta, passos demonstrados e peso de imitação. Retomada usa a configuração gravada no checkpoint.                                                                                                                                                                                                                                                       |
| `ai/run_experiment.py` | Alterado | Coordena `--full`, `--players`, `--opponent`, demonstrações e arquitetura, prepara URL e mantém limites de tempo/readiness. Cenário antigo não é convertido implicitamente.                                                                                                                                                                                                                          |
| `ai/browser_smoke.mjs` | Alterado | Confere dimensão configurada, preserva trace e conta vitórias pelo desfecho explícito. Correção importante: recompensa positiva intermediária não é vitória.                                                                                                                                                                                                                                         |
| `ai/test_combat.py`    | Novo     | Confere arquitetura/checkpoint, demonstrações só no treino, atualização por rótulos, rejeição de schema incompatível e derrota com retorno positivo.                                                                                                                                                                                                                                                 |

**Recompensas de combate:** acerto que destrói tanque = +10 +50; receber tiro =
-10 e ser destruído = -50; interceptar projétil inimigo = +3; destruir barril a
menos de 160 px de um inimigo = +5; entrada no óleo = -1; ação de movimento
bloqueada = -0,5 por decisão. Destruição pelo fechamento também é terminal.
O mundo continua após morrerem outros participantes, até restar um vencedor.

**Execuções em andamento:** `full-teacher-smoke-20261218` verificou transporte e
colisões em cinco episódios, com versão intermediária do motor (100 ms/3°).
Não é medida do modelo final; o resumo antigo do browser contava recompensas
positivas como vitórias, enquanto `episodes.jsonl` já identifica os desfechos.
`full-curriculum-duel-20261218` usa motor definitivo 50 ms/6°, dois participantes,
adversário misto, 30 mil decisões demonstradas e treino DQN + imitação de peso 2.
O processo foi iniciado antes do novo contador `demonstrations_used`: seu rótulo
de política diz epsilon-greedy inclusive durante o aquecimento. Os parâmetros do
comando/metadados, não esse rótulo antigo, identificam a configuração executada.

### 5.4 Inferência publicada e integração de autoridade — em andamento

| Arquivo                                                  | Situação | Funções/símbolos e por que existem                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai/export_model.py`                                     | Novo     | `export_policy` exige arquitetura de combate, exporta pesos/bias, schema, ordem dos sensores, músculos e casos de paridade calculados em PyTorch; grava JSON atomicamente. `main` carrega checkpoint confiável e recebe destino. Exportação não treina.                                                                |
| `frontend/game/src/game/ai/NeuralPolicy.ts`              | Novo     | Construtor valida schema/arquitetura/dimensões/pesos finitos; `values` reproduz Linear → ReLU → Linear → ReLU → Linear; `action` retorna argmax. `loadCombatPolicy` carrega e valida o artefato com cache e verifica paridade PyTorch/JavaScript. Não contém demonstrador.                                             |
| `frontend/game/src/game/ai/NeuralCombatManager.ts`       | Novo     | `update` carrega política e decide a cada 50 ms somente para bots locais autorizados; sustenta movimento pelo motor. `clear` limpa ações na troca de round/autoridade; `destroy` impede carregamento tardio e encerra ações. Falha de carregamento para bots, sem fallback programado.                                 |
| `frontend/game/src/game/scenes/Game.ts`                  | Alterado | `configurePlayer` distingue humano, bot local autorizado e bot remoto; `handleBotRosterChanged` atualiza autoridade; `update` executa apenas bots da lista oficial. `handleRoomJoined` e `handleMatchStarted` usam esse mesmo contrato. Eventos de destruição pela parede consideram qualquer tanque local autorizado. |
| `frontend/game/src/net/contracts.ts`                     | Alterado | `PlayerInfo` adiciona `isAi`/`controllerConnectionId`; `BotRosterPayload` contém roster oficial. Apenas tipos, sem funções executáveis.                                                                                                                                                                                |
| `frontend/game/src/net/GameHubConnection.ts`             | Alterado | `claimBotControl` solicita registro da conexão de jogo; `onBotRosterChanged`/`offBotRosterChanged` registram/removem o recebimento do roster.                                                                                                                                                                          |
| `frontend/game/src/game/managers/NetworkManager.ts`      | Alterado | Após JoinRoom solicita lease antes de emitir RoomJoined; encaminha mudanças do roster e limpa listeners em `destroy`.                                                                                                                                                                                                  |
| `frontend/game/src/game/config/events.ts`                | Alterado | Constante `BotRosterChanged` liga o roster do transporte à cena; não define funções.                                                                                                                                                                                                                                   |
| `frontend/game/src/game/managers/NetworkManager.test.ts` | Alterado | Mock atualizado para o contrato de autoridade; testes de encaminhamento/limpeza serão complementados junto da integração.                                                                                                                                                                                              |

O bot não ganha acesso a outra cor por escolher um número de ação. A conexão de
jogo recebe uma lease do servidor, exclusiva por sala; lobby não se registra
como controlador. A implementação C# e seus testes serão detalhados na próxima
entrega desta etapa. Esta proteção é específica de bots e **não transforma a
física client-authoritative existente em um servidor anticheat autoritativo**.

**Estado de validação:** testes anteriores passaram (30 Python, 117 do jogo e
167 C#); alterações mais recentes de inferência/integração ainda estão sendo
validadas. Nenhum modelo de combate foi publicado como aprovado até aqui.

#### 5.4.1 Contrato C# da autoridade

| Arquivo                                                       | Situação | Funções/símbolos e por que existem                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/TankIt.Api/Hubs/Dtos/BotRosterDto.cs`            | Novo     | DTO `RoomId`/`Players` transporta a lista oficial; sem funções.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `backend/src/TankIt.Api/Hubs/Dtos/PlayerInfo.cs`              | Alterado | `IsAi` e `ControllerConnectionId` distinguem participante virtual da conexão humana autorizada; sem funções novas.                                                                                                                                                                                                                                                                                                                                                                       |
| `backend/src/TankIt.Api/Hubs/IGameClient.cs`                  | Alterado | Assinatura `BotRosterChanged` adiciona o evento tipado de atualização.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `backend/src/TankIt.Api/Services/RoomService.cs`              | Alterado | `RegisterGameClient` registra uma conexão de jogo, não a aba do lobby. `RefreshBotController` mantém uma única lease e escolhe sucessor registrado quando necessário. `ControlsBots` consulta autoridade. `GetRoomPlayers` acrescenta participantes IA do campeonato com lease atual, sem inventar usuários no banco. `TrackLeave`/`EvictRoomAsync` limpam registros e transferem/revogam autoridade.                                                                                    |
| `backend/src/TankIt.Api/Hubs/GameHub.cs`                      | Alterado | `RequireRoomMember` impede gerência externa; `AddBot`/`RemoveBot` alteram apenas vagas livres antes da primeira partida e persistem participantes `IsAi`, sem `UserId`; `ClaimBotControl` registra a conexão e publica roster. `ValidateBotActor` bloqueia movimento/disparo de bot por conexão não autorizada. `BotRoster` monta o DTO. `JoinRoom` compartilha o lock de participantes com AddBot para não assumir cor de IA. `LeaveRoom`/`OnDisconnectedAsync` publicam transferência. |
| `backend/tests/TankIt.Api.Tests/Fakes/RecordingGameClient.cs` | Alterado | `BotRosterChanged` grava eventos para testes; não controla o jogo.                                                                                                                                                                                                                                                                                                                                                                                                                       |

Não há migração de banco: `IsAi`/usuário opcional já existem nos participantes de
campeonato/partida. As novas funções usam esse modelo, sem criar uma tabela de
experiências para o replay, que continua local em RAM. Testes dedicados da lease
e do fluxo real SignalR serão registrados na entrega seguinte.

#### 5.4.2 Verificação do primeiro bloco

Passaram 31 testes Python (incluindo exportação/paridade), 121 testes TypeScript,
typecheck e ESLint dos arquivos novos/alterados. Os testes C# existentes passaram
167/167 antes do ajuste final de atomicidade de JoinRoom. Um teste de transporte
foi ajustado de identidade de objeto para igualdade de conteúdo: o roster oficial
agora produz um DTO novo, e não reutiliza a referência do JoinRoom original.
`NeuralPolicy.test.ts` testa saída linear negativa/ReLU/argmax e rejeição de
sensor/músculo/peso inválido; `main.test.ts` confere roteamento explícito de prática
e arena completa. Ainda não é a aprovação de desempenho do modelo em treino.

### 5.5 Bots no lobby, transferência e partida real

| Arquivo                                                                 | Situação | Funções/símbolos e por que existem                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/app/src/net/contracts.ts`                                     | Alterado | `PlayerInfo`/`BotRosterPayload` espelham a classificação e lease oficiais. Tipos, sem funções.                                                                                                                                                                                                                                                                                                                                                                              |
| `frontend/app/src/net/LobbyHubConnection.ts`                            | Alterado | `addBot`/`removeBot` invocam os métodos oficiais; `onBotRosterChanged`/`offBotRosterChanged` permitem sincronizar a lista sem reconectar. Lobby não solicita ClaimBotControl.                                                                                                                                                                                                                                                                                               |
| `frontend/app/src/shell/LobbyScreen.tsx`                                | Alterado | `changeBot` gerencia vaga e erros em inglês; callback estável `onBotRoster` recebe alterações. `joinRoom`, `leaveRoom` e cleanup pareiam listeners. Botões Add/Remove AI usam apenas cores livres; Start exige ao menos dois participantes e espera alterações pendentes. Humano mantém sua cor/teclado.                                                                                                                                                                    |
| `frontend/app/src/shell/LobbyScreen.test.tsx`                           | Alterado | FakeHub espelha gerência/roster; teste adiciona/remove bot sem perder o humano; testes de Start incluem o segundo participante exigido; cleanup verifica o novo listener.                                                                                                                                                                                                                                                                                                   |
| `backend/tests/TankIt.Api.Tests/Hubs/GameHubBotTests.cs`                | Novo     | Quatro testes verificam participante persistido sem identidade humana, inclusão no match, lease por conexão (inclusive duas abas do mesmo usuário), transferência apenas para cliente de jogo, revogação, rejeição de invasão de cor, gerência externa e disparo/destruição de projétil por não proprietário.                                                                                                                                                               |
| `backend/tests/TankIt.Api.Tests/Integration/GameHubIntegrationTests.cs` | Alterado | `Bots_UseRealSignalRLease_MovementAndOwnershipTransfer` usa duas conexões SignalR reais, rejeita movimento indevido, recebe movimento válido e observa transferência após disconnect.                                                                                                                                                                                                                                                                                       |
| `backend/tests/TankIt.Api.Tests/Integration/BrowserBotMatchTests.cs`    | Novo     | `BrowserFactAttribute` marca o teste local como ignorado sem URL explícita. `FullMatch_NeuralBotsHumanKeyboardOwnershipTransferAndSettlement` inicia Kestrel em porta efêmera, JWTs de teste e EF InMemory isolado, cria dois humanos/dois bots, executa Chrome e confere término/persistência. Não acessa banco de produção.                                                                                                                                               |
| `ai/browser_client.mjs`                                                 | Novo     | `launchBrowser` cria Chrome/perfil temporário e devolve `tab`/`close`; classe `Tab` fornece `command`, `evaluate`, `waitFor`, `navigate`, `close`, com timeout e coleta de erros. CDP usa Node/Chrome existentes, sem dependência npm adicional. Perfil temporário exclusivo é removido ao encerrar.                                                                                                                                                                        |
| `ai/browser_match.mjs`                                                  | Novo     | `makePage` abre cada cliente com sessão de teste isolada; fluxo verifica controle humano, rede carregada, bots agindo, espelho remoto, transferência e Overlay após partida completa. Não força vencedor nem teleporta tanques. Tokens vêm de variáveis do processo e não são impressos.                                                                                                                                                                                    |
| `frontend/game/src/game/main.ts`                                        | Alterado | `diagnostics` expõe a instância Phaser somente com `aiDiagnostics=1` para inspeção automatizada. Não muda o controlador.                                                                                                                                                                                                                                                                                                                                                    |
| `frontend/game/src/game/objects/Tank.ts`                                | Alterado | `getCombatVelocity` usa velocidade real no local e estimativa recente de posições no remoto; `receiveRemoteState` atualiza essa estimativa sem mover fisicamente o remoto. Evita ensinar “inimigos móveis” e apresentar velocidade sempre zero na partida online. `fireRemoteProjectile` respeita o tiro já autorizado pelo dono mesmo com drift de recarga e não o retransmite após troca de lease. Falha de tiro informa a cor do tanque correto, não sempre a do humano. |
| `frontend/game/src/game/objects/Tank.test.ts`                           | Alterado | Confere modo externo sem reset de velocidade/teclado, velocidade remota expirada, tiro recebido durante drift e ausência de reenvio após transferência.                                                                                                                                                                                                                                                                                                                     |
| `frontend/game/src/game/scenes/Game.ts`                                 | Alterado | Interceptações usam autoridade de qualquer tanque local, incluindo bots, para publicar colisão; os sensores usam velocidade remota estimada.                                                                                                                                                                                                                                                                                                                                |
| `backend/src/TankIt.Api/Hubs/GameHub.cs`                                | Alterado | `ProjectileDestroy` aplica a mesma proteção de lease de disparo para projéteis de bots.                                                                                                                                                                                                                                                                                                                                                                                     |

**Evidência inicial:** 82 testes do app passaram; 172 testes C# passaram, incluindo
lease real SignalR. O teste local adicional de Chrome concluiu uma partida normal
com dois humanos/dois bots, transferência e gravação, em 44 s. Esse teste usou o
checkpoint candidato do duelo para validar integração, não para aprovar qualidade
com quatro jogadores. A primeira asserção de movimento era excessivamente presa
a 200 ms de relógio de parede: com treino/Chrome concorrentes havia um único
frame físico nesse intervalo. Foi substituída por espera limitada até movimento
real (>5 px), sem falsificar input nem alterar a simulação.

Também foram corrigidos dois erros de compilação **do novo teste**, antes da
execução: declaração C# `var` múltipla e nome `FinishedAt` (o modelo usa `EndedAt`).
Um aviso React de `flexWrap` foi corrigido usando `sx`; não foi silenciado.

Com o jogo dev ativo em 5178, o comando opt-in é:

```bash
TANKIT_BROWSER_GAME_URL=http://127.0.0.1:5178/ .dotnet/dotnet test backend/TankIt.sln --no-restore --filter FullyQualifiedName~BrowserBotMatchTests
```

### 5.6 Currículo completo e medidas intermediárias

| Corrida local                             | Política / cenário                                                            | Resultado observado                                                                                                                               |
| ----------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `full-curriculum-duel-20261218`           | 1.000 episódios de treino; 2 tanques, adversário misto, seed 42               | 190.895 decisões, 190.640 updates, 1.007,5 s; 384 vitórias/616 derrotas durante exploração (não é avaliação). Últimos 100 episódios: 50 vitórias. |
| `full-eval-duel-scripted-20261218`        | Pesos congelados; 50 duelos vs programado, cenário seed 2026                  | 21/50 vitórias, sem timeout/erro.                                                                                                                 |
| `full-baseline-duel-scripted-20261218`    | Ações aleatórias; mesmos 50 cenários iniciais e adversário                    | 3/50 vitórias, sem timeout/erro.                                                                                                                  |
| `full-eval-four-scripted-before-20261218` | Rede do duelo congelada; 4 tanques vs 3 programados, seed 2026                | 7/50 vitórias; ainda insuficiente para declarar concluída a adaptação a quatro participantes.                                                     |
| `full-curriculum-four-20261218`           | Retoma checkpoint do duelo; 1.500 episódios previstos vs 3 adversários mistos | Em execução. Configuração/histórico do checkpoint preservados, replay recomeça vazio. Não se contam resultados futuros como concluídos.           |

O duelo de treino registrou 383 abates atribuídos ao agente, 478 interceptações,
73 barris destruídos perto do adversário, 116 entradas em óleo e 13.758 decisões
de movimento bloqueado. Há 384 vitórias porque o ambiente pode eliminar o outro
tanque sem atribuir abate ao agente. Esses contadores mostram eventos exercitados,
não que a rede aprendeu a evitar todos os perigos.

**Fixture de estresse, separada da regra normal:** `FullArenaScene.create` valida
`wallStartMs`/`wallIntervalMs`; `resetRound`/`update` usam esses valores e `result`
os registra. `ai/run_experiment.py` expõe `--wall-start-ms` e `--wall-interval-ms`.
Defaults continuam 25.000/10.000 ms, iguais ao servidor. Valores menores (mínimo
1.000 ms) permitem testar fechamento cedo; resultados desses testes serão
identificados como estresse, não misturados às partidas normais.

`combat.test.ts` também passou a conferir desvio de óleo em caminhos equivalentes
e abandono de movimento quando o bot perde autoridade. A exportação atual em
`public/models/combat-v1.json` é **candidata para integração**, ainda não a aprovação
final do treino de quatro participantes; será substituída e identificada na entrega.

#### 5.6.1 Regressões de round e acompanhamento

- O teste local foi repetido em modo campeonato, concluindo **dois rounds** e
  persistindo ambos em 93 s, ainda com o candidato do duelo. `BrowserBotMatchTests`
  aceita `TANKIT_BROWSER_MODE=championship`; `browser_match.mjs` solicita Next pelo
  evento usado pelo Overlay e confere o reset antes do segundo round.
- Ao preparar esse teste foi corrigido `Game.handleMatchStarted`: chama
  `matchManager.reset()` e destrói os projéteis antigos (`clear(true, true)`). Sem
  reset, a trava `ended` do primeiro round continuaria armada nos seguintes.
- `ai/run_experiment.py` passou a aceitar `--port` para avaliações simultâneas em
  arena completa; `FullArenaScene.connect` valida a porta e mantém o host fixo
  local. `browser_smoke.mjs` acompanha a porta indicada por `AI_SERVER_PORT`.
  `test_run_experiment.py` rejeita portas inválidas antes de abrir processos.
  A porta padrão continua 8765; o treino em andamento não foi interrompido.
- `export_model.export_policy` inclui 32 casos numéricos (seed fixa), configuração
  de treino e SHA-256 do checkpoint de origem quando chamado pelo CLI. Isso permite
  verificar qual modelo foi entregue e se o cálculo JavaScript acompanha PyTorch.

O primeiro bloco completo está no commit `36f5d2c`; os artefatos locais de treino
continuam preservados em `ai/runs/`. O arquivo público candidato ainda não deve
ser confundido com um checkpoint que venceu a avaliação final de quatro tanques.

### 5.7 Correção da representação de navegação — combat-v2

**Problema medido:** snapshot intermediário de quatro participantes (279.354
updates acumulados) venceu 8/50 contra três programados, contra 7/50 antes da
adaptação. Não há melhora convincente nessa amostra. O treino v1 foi encerrado
intencionalmente em 587 episódios completos, não 1.500: 97 vitórias, 490 derrotas,
113.353 novos updates, 772,9 s. Checkpoint/métricas foram preservados. O resumo
marca `complete=false` e registra fechamento do socket durante SIGINT; esse erro
de encerramento é consequência da interrupção planejada, não uma corrida aprovada.

**Hipótese de correção:** v1 informava próximo ponto por `dx/largura`,
`dy/altura`. Para uma célula à frente, isso pode ser apenas ~0,067, e a MLP ainda
precisa combinar esses números com orientação absoluta para descobrir se gira
para a direita ou esquerda. v2 informa `sin(ângulo_rota - ângulo_canhão)` e
`cos(ângulo_rota - ângulo_canhão)`, análogos ao sensor de mira já utilizado.
É engenharia de sensores, não uma regra que escolhe a ação no controlador final.
Mantém 36 entradas e 6.918 parâmetros, mas exige pesos novos e schema novo.

| Arquivo                                     | Situação nesta revisão | Funções/símbolos e por que mudaram                                                                                                                                                                                                             |
| ------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/game/src/game/ai/combat.ts`       | Alterado               | `COMBAT_SCHEMA` vira `combat-v2`; `COMBAT_FEATURES` troca apenas os índices 14/15 para `routeSin`/`routeCos`. `observeCombat` calcula o ângulo relativo da rota; `demonstrationAction` lê esse ângulo diretamente, preservando sua estratégia. |
| `frontend/game/src/game/ai/combat.test.ts`  | Alterado               | Novo teste confere rota alinhada e giro de 90°, para não confundir seno/cosseno ou sinal de rotação.                                                                                                                                           |
| `ai/agent.py`                               | Alterado               | `DQNConfig.combat_schema` é persistido e validado. Default v1 permite carregar checkpoints v1 antigos honestamente, sem reinterpretá-los como v2.                                                                                              |
| `ai/session.py`                             | Alterado               | Validação exige schema do checkpoint, em vez de aceitar todo vetor de tamanho 36 como se tivesse a mesma semântica.                                                                                                                            |
| `ai/runner.py` / `ai/run_experiment.py`     | Alterados              | CLI recebe schema explicitamente; corridas novas `--full` usam v2. Retomar um checkpoint v1 contra a cena v2 é rejeitado, não convertido.                                                                                                      |
| `ai/export_model.py`                        | Alterado               | Lista de sensores/artefato e destino passam a `combat-v2.json`; exportador rejeita arquitetura antiga ou schema v1 mesmo com 36 entradas.                                                                                                      |
| `frontend/game/src/game/ai/NeuralPolicy.ts` | Alterado               | Loader passa a exigir/carregar o artefato v2; sem fallback para o candidato v1.                                                                                                                                                                |
| `ai/test_combat.py`                         | Alterado               | Dados de teste atualizados para v2; novo teste rejeita pesos v1 na sessão/exportação v2.                                                                                                                                                       |

**Nova corrida:** `full-v2-four-20261218`, a partir de pesos novos, quatro tanques,
adversários mistos, seed do cenário 73 e da rede 7, 25 mil decisões demonstradas,
peso de imitação 4, learning rate 0,0005, decaimento epsilon 25 mil, limite de
1.200 episódios/2.400 s. Esta é uma hipótese em teste; não se atribui ganho antes
da avaliação congelada. O artefato público v1 intermediário é arquivado nos runs.

### 5.8 Robustez de execução e diagnóstico de comportamento

Uma avaliação inicial v2 (`full-v2-eval-warm-20261218`) abortou após seis episódios
com `Cannot read properties of undefined (reading 'tweens')`. Seus resultados
**não são uma avaliação completa**. Duas repetições curtas de dez episódios não
reproduziram o erro. Portanto, não é correto afirmar que uma causa exata foi
provada só pelo texto da exceção. A inspeção identificou um caminho vulnerável:
callback de HUD já copiado pelo emitter pode executar após sua destruição naquele
mesmo frame. Foi protegido e coberto por regressão; a avaliação longa será repetida.

Também se observou que o relógio absoluto do Phaser alterava a fase de disparo na
abertura entre duas execuções com a mesma seed. Spawns/barris eram iguais, mas
isso não tornava as partidas idênticas. A fase agora usa tempo decorrido do round.
Não se promete determinismo bit a bit da física; seeds especificam o cenário.

| Arquivo                                            | Situação nesta revisão | Funções/símbolos e por que existem/mudaram                                                                                                                                                                                       |
| -------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/game/src/game/objects/AmmoGauge.ts`      | Alterado               | `consumeGauge`, `recharge`, `update` e callback do alarme ignoram objetos sem cena/inativos; cleanup do listener não basta se o emitter já copiou a lista naquele frame.                                                         |
| `frontend/game/src/game/objects/AmmoGauge.test.ts` | Alterado               | Fake destroy espelha perda da cena; regressão chama update/tiro/recarga após destruição e exige ausência de tween/erro.                                                                                                          |
| `frontend/game/src/game/objects/Tank.ts`           | Alterado               | `update`, `fire`, `spawnProjectile` ignoram tanque destruído, inclusive pacote remoto atrasado.                                                                                                                                  |
| `frontend/game/src/game/scenes/Game.ts`            | Alterado               | `combatStartedAt`, inicializado na entrada/início do round, faz `readCombatWorld` publicar tempo de round, não uptime da cena.                                                                                                   |
| `frontend/game/src/game/scenes/FullArenaScene.ts`  | Alterado               | `resetRound` inicializa o mesmo relógio; chamadas de pause só ocorrem quando a cena está ativa, evitando avisos de “non-running Scene”. Erros de comandos incluem stack e são reportados antes do fechamento.                    |
| `ai/run_experiment.py`                             | Alterado               | `wait_successful` acompanha ambos os filhos e falha assim que qualquer um sair com erro; `finally` ainda limpa todos. Antes, gather podia esperar o browser até o timeout mesmo depois de o servidor ter falhado.                |
| `ai/test_run_experiment.py`                        | Alterado               | Regressão combina servidor que falha com browser que nunca acaba e exige falha imediata/limpeza das tarefas.                                                                                                                     |
| `ai/browser_smoke.mjs`                             | Alterado               | Coleta/imprime também console.error, não apenas exceções não tratadas; falhas capturadas pela cena deixam evidência antes do encerramento.                                                                                       |
| `frontend/game/src/game/ai/NeuralPolicy.ts`        | Alterado               | Loader exige casos de paridade e saídas finitas com dimensão seis, compara valores **e argmax**. NaN não pode passar silenciosamente por uma comparação numérica.                                                                |
| `frontend/game/src/game/ai/NeuralPolicy.test.ts`   | Alterado               | Rejeita ausência/NaN da paridade, valida recarga após falha e cache após sucesso.                                                                                                                                                |
| `frontend/game/src/game/ai/NeuralCombatManager.ts` | Alterado               | Falha de carregamento mostra aviso em inglês na tela; `destroy` remove aviso e o catch ignora resolução tardia de uma cena destruída. Continua sem fallback programado.                                                          |
| `ai/analyze_trace.py`                              | Novo                   | `analyze` alinha cada resposta à observação correspondente pelo requestId e mede distribuição de ações/acerto por rótulo do demonstrador; `main` lê trace e imprime relatório. É diagnóstico, não treino e nem prova de vitória. |
| `ai/test_trace_analysis.py`                        | Novo                   | Confere alinhamento antes da ação e rejeita comandos inválidos/sem observação.                                                                                                                                                   |

Até essa revisão passaram 34 testes Python e 130 do jogo; os testes novos de
análise serão executados junto da próxima verificação. O treino v2 principal usa
bundle de produção estável; edições de fonte não alteram uma arena em andamento.
Avaliações em dev não devem coexistir com edições/HMR desses arquivos: as próximas
corridas serão iniciadas depois dos commits e mantidas sem alterações de frontend.

### 5.9 Retomada, ações raras e verificação mecânica

O bundle anterior do treino v2 também abortou, depois de **411 episódios** e
80.550 updates, antes de receber as proteções de ciclo de vida da seção 5.8.
Foram preservados 25 mil comandos demonstrados, 129 episódios dessa fase (32
vitórias) e 282 de epsilon-greedy (33 vitórias). Foi uma execução interrompida,
não 1.200 episódios concluídos. O executor antigo também precisou de encerramento
do browser restante; a revisão fail-fast elimina essa espera nas novas corridas.

Depois das proteções, `full-v2-eval70k-20261218` completou **50/50** episódios
sem erro/timeout com pesos congelados do snapshot de 70.729 updates: **9 vitórias**
contra três programados, 28 abates, 43 interceptações, cinco barris próximos ao
inimigo, oito entradas em óleo e 841 contatos bloqueados. Não é a avaliação final.

O trace alinhado de 7.659 decisões mostrou **94,37% de concordância** com o
demonstrador, mas somente **0/88** situações em que o demonstrador escolheria ré
foram acertadas. Para tiro foram 325/412 (78,88%). A média alta escondia uma
classe rara importante. Concordância não equivale a taxa de vitória.

**Ajuste explícito:** `full-v2-balanced-20261218` retoma os 80.550 updates com
buffer vazio, cenário seed 74 e rede seed 7, até 1.000 episódios/2.400 s. Usa o
bundle corrigido, tempo de round e `--balance-imitation`. A perda auxiliar pondera
classes inversamente à frequência no minibatch, limitada a pesos entre 0,5 e 8.
Isso não força uma ação durante jogo/avaliação; muda apenas o gradiente no treino.
Arquitetura/pesos iniciais e configuração restante do checkpoint são preservados.

| Arquivo                                                 | Situação nesta revisão | Funções/símbolos e propósito                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ai/agent.py`                                           | Alterado               | `DQNConfig.balance_imitation` persiste/valida a opção; `learn` calcula pesos por classe somente quando ela está ativa. Defaults antigos continuam sem balanceamento.                                                                                                                                                                                                                                                     |
| `ai/runner.py`                                          | Alterado               | Flag de balanceamento só permite alteração em modo train; `replace` troca explicitamente a configuração imutável ao retomar, sem reinterpretar pesos nem resetar arquitetura.                                                                                                                                                                                                                                            |
| `ai/run_experiment.py`                                  | Alterado               | Expõe/valida/encaminha `--balance-imitation` apenas no treino completo.                                                                                                                                                                                                                                                                                                                                                  |
| `ai/test_combat.py`                                     | Alterado               | Novo teste exige maior peso para a classe rara, limites finitos e os mesmos 6.918 parâmetros.                                                                                                                                                                                                                                                                                                                            |
| `ai/browser_arena.mjs`                                  | Novo                   | Fixture local via CDP: abre prática e carrega a rede, confere um humano/três bots; depois interrompe os bots **somente para injetar condições mecânicas controladas**. Testa remoção real de parede, barril→óleo, overlap/desaceleração, aviso/morte pela parede, tecla R, restauração de mapa/munição e ausência de óleo atrasado do round anterior. Não conta essas condições injetadas como vitórias nem como treino. |
| `frontend/game/src/game/ai/NeuralCombatManager.test.ts` | Novo                   | Testes de carregamento único, decisões de 50 ms, movimento entre decisões, nenhum controle remoto, carregamento tardio após destroy e erro visível em inglês sem fallback.                                                                                                                                                                                                                                               |
| `frontend/game/src/game/ai/NeuralPolicy.test.ts`        | Alterado               | Teste adicional lê o JSON público e confere os 32 casos PyTorch e seus argmax. CI exige que o artefato realmente exista.                                                                                                                                                                                                                                                                                                 |
| `frontend/game/public/models/combat-v2.json`            | Novo                   | Artefato portátil com pesos/bias, contrato de sensores/músculos, configuração, hash do checkpoint e 32 casos de paridade. **Candidato inicial** desse bloco: snapshot de 70.729 updates, ainda será substituído se o treino balanceado for aprovado. Não contém funções executáveis.                                                                                                                                     |
| `README.md`                                             | Alterado               | Link de entrada para este roteiro; sem funções.                                                                                                                                                                                                                                                                                                                                                                          |
| `frontend/game/README.md`                               | Alterado               | Corrige status local/online antigo e documenta lobby, prática, inferência sem Python, contrato v2 e limites de autoridade; sem funções.                                                                                                                                                                                                                                                                                  |

**Validação desse bloco:** 37 testes Python e 135 do jogo passaram. Fixture de
arena passou com todos os indicadores verdadeiros. Teste online v2 em campeonato
completou dois rounds e persistência em 66 s; sem forçar resultado nem usar
demonstrador nos bots. Modelo do teste: candidato de 70.729 updates. Para repetir
a fixture mecânica: `node ai/browser_arena.mjs` com dev server em 5178 (ou
`AI_GAME_URL` apontando para o servidor escolhido).

### 5.10 Guia curto para revisar a entrega completa

Não tente aprender pelos 6.918 números do JSON. Leia nesta ordem:

1. **Dados:** `combat.ts`, lista `COMBAT_FEATURES` e `observeCombat`. São 36 números
   descrevendo o momento atual; `waypoint` oferece direção de navegação, não ação.
2. **Cérebro:** `model.py`, `TankBrain.forward`. Cada Linear soma entradas×pesos+bias;
   ReLU age só nas ocultas. Saem seis valores, não seis movimentos simultâneos.
3. **Escolha:** `NeuralPolicy.action` ou `DQNAgent.select_action`. O índice do maior
   valor escolhe a ação. No treino, exploração/demonstrações podem escolher outra.
4. **Músculos:** `CombatMotor.set/update` → `Tank.applyAction`. A decisão vira movimento,
   giro ou um disparo. O motor não escolhe estratégia.
5. **Consequência:** `FullArenaScene.onCombatEvent/onTankEliminated/publishStep`.
   A física real gera nova observação, recompensa e término; não o modelo.
6. **Memória e aprendizado:** `TrainingSession.handle` monta a experiência da ação
   anterior; `ReplayBuffer` guarda transições; `DQNAgent.learn` calcula perda TD,
   perda auxiliar, backward e Adam. **É aqui que pesos mudam.**
7. **Jogar com o aprendido:** `export_model.py` → JSON → `NeuralPolicy` no navegador.
   A partida não chama backward, não altera pesos e não precisa de Python.
8. **Multiplayer:** `Game.configurePlayer` e `GameHub.ClaimBotControl`. A lease define
   **quem executa** o bot e publica eventos; não qual ação a rede escolhe.

O desenho mental é: **mundo → sensores → rede → índice da ação → motor → mundo**.
Durante treino há um segundo caminho: **resultado → experiência → minibatch →
perda → gradientes → novos pesos**. O demonstrador fornece exemplos nessa fase;
não é uma saída escondida do controlador publicado.

Limite importante: a política é híbrida (planejador de rota + MLP treinada com
recompensas e exemplos), não um agente que descobriu toda a estratégia sozinho.
Conclusão e métricas finais serão acrescentadas após a última avaliação, incluindo
o que ainda falha. Os resultados anteriores permanecem como histórico de aprendizado.

**Ajuste de verificação:** o teste dos casos públicos inicialmente importava
`node:fs`, mas o tsconfig do jogo é de navegador e não inclui tipos Node. A leitura
foi substituída por importação Vite `?raw`, sem adicionar dependências de servidor
ao frontend. Typecheck e os 135 testes do jogo passaram com essa correção.

### 5.11 Avaliação de seleção e currículo de fechamento

Snapshot de seleção **132.716 updates**, ainda não a escolha final publicada:

| Corrida                              | Cenário / política                                            | Vitórias   | Erros / cortes |
| ------------------------------------ | ------------------------------------------------------------- | ---------- | -------------- |
| `full-v2-eval-balanced130k-20261218` | 4 tanques, rede vs 3 programados, seed 2026                   | **25/100** | 0 / 0          |
| `full-v2-baseline-four-20261218`     | 4 tanques, ações aleatórias vs 3 programados, mesmo cenário   | **4/100**  | 0 / 0          |
| `full-v2-eval-duel-20261218`         | 2 tanques, rede vs programado, seed 2026                      | **25/50**  | 0 / 0          |
| `full-v2-eval-three-20261218`        | 3 tanques, rede vs 2 programados, seed 2026                   | **18/50**  | 0 / 0          |
| `full-v2-eval-duel-random-20261218`  | 2 tanques, rede vs adversário aleatório                       | **38/50**  | 0 / 0          |
| `full-v2-eval-four-random-20261218`  | 4 tanques, rede vs 3 aleatórios                               | **30/50**  | 0 / 0          |
| `full-v2-stress-four-20261218`       | 4 tanques, aviso com 1 s e anéis a cada 3 s, vs 3 programados | **3/30**   | 0 / 0          |

As avaliações têm `updates_during_run=0`. A referência aleatória usa a mesma
sequência de cenários iniciais, não um replay físico idêntico da partida. No teste
de 100 com programados, houve vitórias nas quatro cores: green 10/25, red 8/31,
dark 3/14 e blue 4/30. Distribuição/sucesso variam por spawn; não se promete
dificuldade uniforme nem agente imbatível.

O novo trace de 16.817 decisões mostrou 91,72% de concordância total com o
demonstrador — **menor** que os 94,37% anteriores, embora o desempenho melhorasse.
Ré passou para **85/197 (43,15%)** e tiro para **733/838 (87,47%)**. Isso ilustra
por que otimizar apenas a média de classificação esconderia erros relevantes.
Não se pode atribuir toda a diferença só ao balanceamento: também houve mais
updates e os conjuntos de estados visitados são diferentes.

**Currículo de fechamento:** as partidas normais do treino terminavam em geral
antes de o anel realmente explodir; até 461 episódios o máximo foi 624 decisões,
~31 s, contra primeira explosão normal em ~35 s. A fixture mecânica não substitui
experiência da rede. Por isso foi criada a corrida `full-v2-hazards-20261218`,
partindo do snapshot de 132.716: **350 episódios concluídos**, 29.738 novos updates
(total 162.454), 87 vitórias durante exploração, 203,2 s, sem erros/cortes. Usou
seed 75, adversários mistos e fechamento 1.000/3.000 ms para gerar exemplos de
fuga/centro com frequência. É um ramo do currículo, não soma de todos os updates
do outro treino normal em paralelo. Será comparado em partida normal e estresse
antes de escolher pesos para publicação.

Uma tentativa de iniciar a pré-avaliação em tempo real usou uma porta ainda
ocupada por outra corrida (`full-v2-realtime-preflight-20261218`). Falhou antes da
conexão com `address already in use`, sem episódios e sem alterar pesos. Não entra
na tabela de desempenho; a medição em tempo real será repetida com porta livre e
sem treinos concorrentes para não confundir contenção de CPU com comportamento.

Esses resultados usam os arquivos/funções já inventariados; esta etapa acrescenta
evidência neste documento, sem introduzir outro controlador ou dependência.

### 5.12 Currículo misto após rejeitar o ramo de fechamento

**Ramo rejeitado:** `full-v2-hazards-eval-normal-20261218` venceu apenas **5/100**
no cenário normal; `full-v2-hazards-eval-stress-20261218`, **2/50** no fechamento
acelerado. Ambos concluíram sem erros/cortes e sem updates. Portanto, 87 vitórias
durante o treino desse ramo não justificam publicá-lo. Os pesos anteriores foram
mantidos. A queda é compatível com esquecimento/distribuição enviesada ao treinar
apenas perigo e reiniciar o replay; essa explicação é uma hipótese, não uma prova
causal isolada.

**Próxima tentativa:** `full-v2-mixed-curriculum-20261218` parte novamente do
snapshot saudável de 132.716 updates, não do ramo que regrediu. São até 500
episódios, seed 76, com **três rounds normais e um de fechamento acelerado** em
cada ciclo de quatro. O mesmo replay contém os dois regimes para não apagar
imediatamente os exemplos normais. Nenhuma métrica futura é tratada como resultado.

| Arquivo                                           | Situação nesta revisão | Funções/símbolos e propósito                                                                                                                                                                                                                                                     |
| ------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/game/src/game/ai/combat.ts`             | Alterado               | `wallSchedule` valida episódio/intervalos e devolve tempos normais ou de fixture conforme o ciclo explícito; não participa da escolha neural de ações.                                                                                                                           |
| `frontend/game/src/game/ai/combat.test.ts`        | Alterado               | Confere defaults, fixture permanente, ciclos 3+1 e rejeição de intervalo inválido.                                                                                                                                                                                               |
| `frontend/game/src/game/scenes/FullArenaScene.ts` | Alterado               | `create` lê/valida `curriculumEvery`; `resetRound` seleciona tempos ativos; `update` usa intervalo ativo e `result` registra o regime real daquele episódio. Default zero mantém comportamento anterior. A partida online `Game` continua com tempos do servidor, sem currículo. |
| `ai/run_experiment.py`                            | Alterado               | Expõe/valida `--curriculum-every` e o leva à URL completa.                                                                                                                                                                                                                       |
| `.gitignore`                                      | Alterado               | Ignora apenas `frontend/game/dist-curriculum/`, bundle temporário usado para não reconstruir o diretório servido ao treino normal ainda em andamento. Sem funções.                                                                                                               |

O bundle temporário é servido localmente em 5180 e usa Python em 8767. O treino
normal continua em 5179/8765; avaliações usam porta livre separada. Não foram
interrompidos serviços do usuário nem modificadas regras online para facilitar
a avaliação. Os 136 testes do jogo passaram após essa alteração.

`ai/test_run_experiment.py` também foi alterado: o novo teste
`test_curriculum_requires_a_valid_full_arena_interval` rejeita currículo fora da
arena completa e intervalos inválidos antes de abrir processos.

### 5.13 Execução longa, memória do verificador e perda de conexão

O treino normal `full-v2-balanced-20261218` terminou os **1.000 episódios**:
199.591 decisões, 199.336 novos updates (total 279.886), 228 vitórias durante
exploração, 1.203,7 s. O servidor registrou `complete=true`, sem erros/cortes e
salvou os pesos. **O comando externo não terminou com sucesso:** o coletor antigo
do navegador excedeu 10 s ao final. Ele mantinha/devolvia todo o histórico,
fazendo o volume da inspeção crescer junto com o treino. Isso é diferente de
afirmar que os 1.000 episódios não rodaram ou que a rede já foi aprovada.

| Arquivo                                                  | Situação nesta revisão | Funções/símbolos e propósito                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ai/browser_capture.mjs`                                 | Novo                   | `createCapture` cria contadores/validações acumulados e cauda de apenas cinco mensagens por direção por padrão. `sent` verifica todas as observações/resets/sequência e soma resultados; `received` acompanha stop. `record` só retém histórico integral quando trace é explicitamente solicitado, com limite. Factory autocontida é injetada no Chrome, sem pacote adicional. |
| `ai/browser_capture.test.mjs`                            | Novo                   | Três testes Node: 250 mil decisões com payload final <10 KB, erro antigo não apagado ao sair da cauda e limite explícito de trace.                                                                                                                                                                                                                                             |
| `ai/browser_smoke.mjs`                                   | Alterado               | Injeta o coletor, consulta contadores e valida resumo, em vez de transferir todas as mensagens num treino normal. `AI_TRACE_PATH` mantém trace de avaliações; limite padrão de 50 mil registros por direção (`AI_TRACE_LIMIT`), com erro explícito se excedido. Não grava trace parcial como se fosse completo.                                                                |
| `frontend/game/src/net/GameHubConnection.ts`             | Alterado               | `notifyConnectionLost` invalida ConnectionId em reconnecting/close e notifica callbacks locais; `onConnectionLost`/`offConnectionLost` pareiam consumidores. Não inventa recuperação de estado que o protocolo não oferece.                                                                                                                                                    |
| `frontend/game/src/game/config/events.ts`                | Alterado               | Constante `NetworkLost`, sem função executável.                                                                                                                                                                                                                                                                                                                                |
| `frontend/game/src/game/managers/NetworkManager.ts`      | Alterado               | `handleConnectionLost` converte a perda do transporte em evento da cena e remove callback no teardown.                                                                                                                                                                                                                                                                         |
| `frontend/game/src/game/scenes/Game.ts`                  | Alterado               | `handleNetworkLost` limpa ações, revoga física dos bots locais, invalida lease local e pausa aquele cliente uma única vez, mostrando instrução em inglês. Impede que uma aba desconectada continue simulando bots como se ainda fosse a dona. Outros clientes continuam com a lease transferida pelo servidor.                                                                 |
| `frontend/game/src/net/GameHubConnection.test.ts`        | Alterado               | Verifica invalidação e remoção de callback após perda.                                                                                                                                                                                                                                                                                                                         |
| `frontend/game/src/game/managers/NetworkManager.test.ts` | Alterado               | Verifica encaminhamento e unsubscribe do mesmo callback.                                                                                                                                                                                                                                                                                                                       |
| `frontend/game/src/game/scenes/Game.ai.test.ts`          | Alterado               | Verifica revogação local, limpeza e pausa idempotente sem trocar o humano por IA.                                                                                                                                                                                                                                                                                              |

**Verificações:** os três testes Node e os 139 do jogo passaram, além de typecheck.
`full-v2-capture-reset1000-20261218` completou **1.000 resets/decisões** no navegador
com o coletor novo, sem erros. Seu limite era **um passo por episódio**: os 1.000
cortes são intencionais e não medem competência ou derrotas. O teste unitário de
250 mil registros verifica o limite de memória/payload que provocava o risco de
escala. O trace de uma avaliação continua disponível quando explicitamente pedido.

**Limite online explícito:** há transferência de bots após queda, mas não há
resincronização completa de mapa/projéteis/partida em uma aba reconectada. Essa aba
para e orienta voltar ao lobby, em vez de usar autoridade/estado obsoletos.
Reconexão transparente exigiria um snapshot autoritativo adicional e não é
simulada silenciosamente por JoinRoom. A lease protege bots; não é anticheat geral.

### 5.14 Seleção do artefato para a partida completa

O treino misto terminou **500/500 episódios**, 91.419 decisões, 91.164 novos
updates (total **223.880**), 126 vitórias durante exploração e 521,5 s, sem
erros/cortes. São 375 rounds com tempos normais e 125 com fechamento acelerado.
O comando e o coletor também concluíram. Não se somam updates de ramos distintos.

Comparação de seleção (seed de validação 2026, 4 tanques, vs 3 programados):

| Checkpoint                                    | Normal | Estresse (seed 2027)      | Decisão                                                                           |
| --------------------------------------------- | ------ | ------------------------- | --------------------------------------------------------------------------------- |
| Snapshot normal de 132.716 updates            | 25/100 | 3/30                      | Referência preservada                                                             |
| Normal após 1.000 episódios / 279.886 updates | 22/100 | Não usado para selecionar | Não é automaticamente melhor por ser mais recente                                 |
| Só perigos / 162.454 updates                  | 5/100  | 2/50                      | Rejeitado                                                                         |
| Misto / 223.880 updates                       | 23/100 | 5/50                      | **Selecionado** para cobrir os dois regimes sem a regressão do ramo só de perigos |

A diferença entre 23/100 e 25/100 não prova superioridade de um checkpoint; são
amostras pequenas. A seleção priorizou cobertura do currículo e preservação do
desempenho, não a alegação de um salto estatístico. O teste separado abaixo usa
seed **9999**, que não foi usada nesses treinos nem para escolher esses pesos.

| Teste separado do modelo selecionado               | Resultado                           |
| -------------------------------------------------- | ----------------------------------- |
| 4 tanques, rede vs 3 programados                   | **22/100 vitórias**, 0 erros/cortes |
| 4 tanques, ações aleatórias vs 3 programados       | **3/100 vitórias**, 0 erros/cortes  |
| 2 tanques, rede vs programado                      | **28/50 vitórias**, 0 erros/cortes  |
| 3 tanques, rede vs 2 programados                   | **16/50 vitórias**, 0 erros/cortes  |
| 4 tanques, rede vs 3 aleatórios                    | **27/50 vitórias**, 0 erros/cortes  |
| Estresse extremo: aviso 1 s / anéis 3 s, seed 9998 | **7/50 vitórias**, 0 erros/cortes   |

Esses testes são as corridas `release-v2-*` em `ai/runs/`. Avaliação tem zero
updates e nenhuma demonstração executada. O cenário de estresse é propositalmente
mais rápido que a regra online 25 s / 10 s; sua taxa baixa permanece registrada
como limitação, não é apresentada como sucesso competitivo.

**Artefato publicado no repositório:**

- JSON: `frontend/game/public/models/combat-v2.json`.
- Origem local: `ai/runs/full-v2-mixed-curriculum-20261218/checkpoint.pt`.
- SHA-256 do checkpoint: `010d843e3586c6e2fa3f7dffcb46d0028e3a6e3878e258600c0f0640ce09624d`.
- SHA-256 do JSON formatado: `e881961fad4b49c32d022154a7721607600088770bab0378cf870c2c593b58f4`.
- 36 → 64 → 64 → 6, 6.918 parâmetros, 32 casos PyTorch/JavaScript.
- O JSON contém apenas os pesos necessários à inferência e metadados, não o replay.
  Para retomar o otimizador em outra máquina, preserve também o `.pt` local.

`ai/export_model.py` foi ajustado para `export_policy` gravar o ativo público com
permissão **0644**: `mkstemp` usava 0600, inadequado se o bundle fosse copiado para
um runtime não-root. `ai/test_combat.py` confere a permissão. O arquivo gerado em
`dist/models/` também está 0644 e tem o mesmo hash do JSON de origem. Esta entrega
substitui o candidato público de 70.729 updates, não os checkpoints locais antigos.

`NetworkManager.handleConnectionLost` também encerra o transporte após a primeira
notificação; seu teste exige idempotência. Assim a reconexão automática não volta
a emitir comandos de uma aba que já perdeu o estado/lease. A recuperação de uma
partida em andamento continua explicitamente não transparente.

**Gates já concluídos com este artefato:** `make ci` passou (lint/format,
typecheck, builds, 139 testes do jogo, 82 do app e 172 C#). Um teste C# local de
navegador é opt-in e aparece como ignorado na CI comum; será executado à parte
com o bundle final. Também passaram 38 testes Python e três testes Node do coletor.
A avaliação em tempo real e a última partida online ainda estão em verificação.

### 5.15 Regressão online: tanque humano órfão e encerramento

A avaliação em tempo real completou **10/10 partidas**, **3 vitórias**, sem
erro/corte e sem updates, em 74,6 s. A fixture mecânica também passou novamente.
Entretanto, o teste final online de produção **falhou** esperando Overlay por
110 s. Esse resultado impediu encerrar a entrega como aprovada naquele momento.

A inspeção encontrou um caminho de encerramento incompleto: o cliente antigo
do humano azul era fechado para testar transferência dos bots, mas sua conexão
de lobby permanecia. O roster ainda mostrava azul, embora já não existisse uma
simulação ativa daquela cor. A parede destruía o tanque remoto no navegador,
mas o callback só notificava o servidor para tanques locais. O servidor podia
continuar contando esse participante como vivo e adiar MatchEnd. Uma conexão
de lobby não pode ser usada como prova de que existe um cliente de jogo ativo.

| Arquivo                                                              | Situação nesta revisão | Funções/símbolos e propósito                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/TankIt.Api/Services/RoomService.cs`                     | Alterado               | `GetRoomPlayers` também informa `ControllerConnectionId` para humanos, a partir das conexões **registradas como jogo**, sem confundir abas do lobby. Monta cópias do DTO para não alterar o registro original; bots continuam usando a lease exclusiva.                                                                                                                                                                            |
| `frontend/game/src/game/scenes/Game.ts`                              | Alterado               | `updateControllerPresence` identifica cores da arena sem controlador ativo. `handleRoomJoined`, `handleBotRosterChanged` e `handleMatchStarted` atualizam essa informação. O callback TileDestroy pode notificar a morte por parede de um tanque órfão; para remoto com dono ativo, mantém o dono como emissor. Não transforma o humano desconectado em IA nem assume seu movimento. Duplicatas continuam idempotentes no backend. |
| `frontend/game/src/game/scenes/Game.ai.test.ts`                      | Alterado               | Regressão compara morte remota com controlador válido e morte órfã; apenas a segunda exige o aviso de fallback com wallStep correto.                                                                                                                                                                                                                                                                                               |
| `backend/tests/TankIt.Api.Tests/Hubs/GameHubBotTests.cs`             | Alterado               | Novo teste mantém o lobby ligado, registra/fecha a aba de jogo e exige ControllerConnectionId nulo para a cor humana órfã.                                                                                                                                                                                                                                                                                                         |
| `ai/browser_client.mjs`                                              | Alterado               | `Tab.waitFor` aceita expressão opcional de diagnóstico e inclui o estado no erro após timeout. Não muda ações nem resultado da partida.                                                                                                                                                                                                                                                                                            |
| `ai/browser_match.mjs`                                               | Alterado               | Esperas de Overlay capturam cena/round, parede, tanques e cores órfãs se falharem, para não depender só de “timed out”.                                                                                                                                                                                                                                                                                                            |
| `backend/tests/TankIt.Api.Tests/Integration/BrowserBotMatchTests.cs` | Alterado               | Em falha, inclui a lista de participantes ainda vivos no servidor, sem expor JWTs.                                                                                                                                                                                                                                                                                                                                                 |

Passaram os testes de regressão e typecheck: **140 do jogo** e **173 C#** (mais um
teste de navegador opt-in). A correção só altera presença/aviso online; não altera
pesos, sensores ou física usada nas avaliações locais. O teste de produção será
repetido com a correção, sem forçar vencedor nem retirar o teste de transferência.

### 5.16 Fechamento: como jogar, revisar e reproduzir

**Aprovação final:** após a correção de presença, o teste
`release-v2-browser-fixed-20261218.log` concluiu **dois rounds de campeonato em
63 s** com o **bundle de produção e os pesos publicados**. Verificou teclado,
carregamento da rede, bots agindo, transferência ao fechar o primeiro cliente,
Overlay/Next, reset e resultados persistidos. Não foi usado vencedor forçado,
teleporte, demonstrador como fallback ou banco de produção.

A CI foi repetida após a correção: lint/format, typecheck e builds aprovados;
**140 testes do jogo, 82 do app e 173 C#** passaram. O teste de navegador aparece
como opt-in/ignorado na CI comum e foi aprovado separadamente. Também passaram
**38 testes Python**, **três Node**, a fixture mecânica e a avaliação em tempo real.
O JSON público e sua cópia em `dist` têm o mesmo hash registrado em 5.14.

**Arquivo criado nesta etapa:**
[`docs/AI_COMBAT_V2_EVALUATION.json`](AI_COMBAT_V2_EVALUATION.json). Não contém
funções: registra arquitetura, hashes do JSON/checkpoint, linhagem do treino,
configuração, sete avaliações com pesos congelados, resultados por cor e gates
de integração. Os dados foram extraídos dos summaries/JSONL; avaliações incompletas,
com erro, com updates ou com outro checkpoint não entram no relatório final.

#### 5.16.1 Jogar

No fluxo normal: entre no lobby, selecione uma cor humana, adicione AI nas cores
livres e inicie. A rede roda localmente no navegador do controlador autorizado;
os demais recebem os eventos normais do jogo. Não é necessário iniciar Python.

Para uma demonstração offline, na raiz do repositório:

```bash
./node_modules/.bin/yarn --cwd frontend/game dev-nolog --port 5173 --strictPort
```

Abra `http://localhost:5173/?practice=1&players=4`. Também aceita `players=2`/`3`.
Uma cor é humana e as demais usam a rede; WASD/setas movimentam e Space atira.
R recria a arena e pode sortear outra cor humana. O modo prática não usa login,
backend ou Python. O preview local em 5179 também serve o build final enquanto
seu processo estiver ativo.

#### 5.16.2 Avaliar sem mudar pesos

Com o preview do jogo ativo, use uma **pasta de saída nova** a cada execução:

```bash
.venv/bin/python ai/run_experiment.py evaluate \
  --full --players 4 --opponent scripted --episodes 30 \
  --scenario-seed 2029 \
  --checkpoint ai/runs/full-v2-mixed-curriculum-20261218/checkpoint.pt \
  --run-dir ai/runs/manual-full-evaluation-new \
  --game-url http://127.0.0.1:5179/ --timeout-seconds 900
```

Acrescente `--realtime` para não acelerar; `--players 2`/`3` varia o roster.
`--policy random` cria referência aleatória; `--opponent random` muda os
adversários, que é outra comparação. Evite treinos concorrentes ao medir FPS/
tempo real. `--port` permite sessões locais separadas; não reutilize uma ocupada.

Para analisar decisões, `AI_TRACE_PATH` solicita trace de uma avaliação curta;
depois execute `python ai/analyze_trace.py <arquivo>`. O treino normal usa
contadores de tamanho fixo, não guarda centenas de milhares de mensagens no Chrome.

#### 5.16.3 Retomar e exportar

O `.pt` local preserva configuração, redes principal/alvo, Adam e contadores;
o replay recomeça vazio. Não carregue checkpoints de terceiros não confiáveis.
`--checkpoint` em modo train retoma esse estado; `--balance-imitation` é um
override explícito do treino, não uma regra aplicada durante a partida.

Só substitua o modelo público depois de avaliar o novo candidato:

```bash
.venv/bin/python ai/export_model.py \
  --checkpoint ai/runs/full-v2-mixed-curriculum-20261218/checkpoint.pt
node node_modules/prettier/bin/prettier.cjs --write frontend/game/public/models/combat-v2.json
./node_modules/.bin/yarn --cwd frontend/game build-nolog
```

Exportar um checkpoint diferente torna o relatório atual histórico; registre novos
hashes e avaliações. Os modelos v1 e de seis sensores não são aceitos como v2.

#### 5.16.4 Limites que permanecem

- É uma IA de dificuldade básica, não uma política perfeita. No teste separado
  de 100 partidas, vitórias por cor: red 7/27, blue 2/22, green 6/28, dark 7/23.
  A diferença entre spawns merece estudo; não foi escondida pela média global.
- Não houve avaliação quantitativa contra jogadores humanos, outros mapas ou
  todas as condições de latência. Benchmarks de vitória usam Phaser local;
  teste online comprova integração, não uma taxa de vitória humana.
- Fechamento extremo 1 s / 3 s continua difícil (7/50); a regra normal é 25 s / 10 s.
- O cérebro recebe navegação planejada e foi treinado também com exemplos. Não é
  RL puro descobrindo toda a estratégia do zero.
- A física continua client-authoritative. Há lease de bots e parada segura da
  aba desconectada, não anticheat completo ou reconexão transparente com snapshot.
- Validações de produção foram **locais**, com build otimizado, SignalR real e EF
  InMemory isolado. Não houve push, deploy ou uso de banco/contas reais de produção.

**Não resta um bloco obrigatório de implementação para jogar esta versão.**
Melhorar dificuldade, uniformidade entre spawns e recuperação de rede são evoluções,
não trabalho oculto apresentado como concluído. Os artefatos locais foram preservados
e as entregas foram commitadas por etapa, sem falsificar horários.

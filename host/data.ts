import type { Engine, Answer, ReviewTicket } from '../shared/contracts'
import type { StoredAgent, Workspace } from './types'
function seed(): Workspace {
  const make = (
    id: string,
    title: string,
    engine: Engine,
    owner: string,
    author: string,
    about: string,
    qa: Answer[]
  ): StoredAgent => ({
    id,
    title,
    engine,
    owner,
    author,
    about,
    qa,
    team: true,
    support: id === 'quotes',
    auto: false,
    revision: 1,
    example: true,
  })
  const agents = [
    make(
      'department',
      '部门知识助手',
      'DSH',
      'department',
      '团队',
      '查询业务分工、工单规范与常见术语',
      [
        [
          '行情问题该转给谁？',
          '先确认是全市场、单个合约，还是只有某台设备出现异常。行情时间和报价更新问题可转行情组，委托状态和成交回报问题可转交易组。',
        ],
        [
          '工单需要提供哪些信息？',
          '写明业务模块、发生时间、预期和实际现象，再附上已完成的排查。截图请先遮盖个人信息。',
        ],
      ]
    ),
    make('options', '期权排障助手', 'Codex', 'sample1', '周宁', '排查期权合约检索、快照写入和定时任务异常', [
      [
        '期权快照没落库，先查什么？',
        '在测试环境记下最近一条快照的时间，触发一次写入，再核对任务执行记录、写入行数和最新快照时间。如果任务成功但写入为零，继续检查数据来源与过滤条件。',
      ],
      [
        '怎样验证修复生效？',
        '使用同一组测试数据重跑，核对快照时间和预期字段。若启用了临时任务，验证后恢复原调度。',
      ],
    ]),
    make('clearing', '清算核对助手', 'OpenCode', 'sample2', '许晨', '核对文件批次、记录条数和清算差异', [
      [
        '两边的记录数不一致，怎么核对？',
        '先对齐业务日期、文件批次和统计口径，再按市场及记录类型分组比较，区分缺失、重复与迟到的记录。',
      ],
      [
        '怎样描述对账差异？',
        '列明业务日期、批次、两边的汇总数和差额，附上已经核对的字段。用测试样例说明即可。',
      ],
    ]),
    make('quotes', '行情答疑', 'DSH', 'owner', '我', '解释行情刷新问题，整理客服转交清单', [
      [
        '期权行情没变化，先确认什么？',
        '请先确认市场和合约代码，再看页面行情时间停在几点。最后确认是只有最新价没变化，还是买卖盘也没有更新。',
      ],
      [
        '行情问题怎样转交技术同事？',
        '记录发生时间、市场、合约代码和客户端版本，说明哪些字段未更新及已核对的情况。无需客户身份信息。',
      ],
    ]),
  ]
  const question = agents[agents.length - 1].qa[0]
  const tickets: ReviewTicket[] = [
    {
      id: 'sample',
      agent: 'quotes',
      title: '行情答疑',
      author: '小林',
      user: 'local-support',
      owner: 'owner',
      type: 'support',
      question: question[0],
      draft: question[1],
      state: 'pending',
      reply: '',
      at: Date.now(),
      revision: 1,
      example: true,
    },
  ]
  return {
    version: 1,
    seq: 1,
    name: '我',
    agents,
    tickets,
    threads: [],
    devices: [],
    projects: [],
    accounts: [],
  }
}
export { seed }

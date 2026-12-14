/* === 万能口语素材生成器（design/86：题库对症的动态漏斗问卷 + 故事骨架层 + 现成英文素材复用） ===
   输入：人设 A → AI 分析当季 P2 题库生成 10~14 张漏斗式动态问题卡（可跳过）→ 现成英文素材/自由经历
   处理：DeepSeek 整合为连贯故事卡（含 spineEn 最小骨架），逐卡对照当季题库产出 coverage
   输出：人设锚点卡 + 素材卡（骨架/完整故事/万能句/中文逻辑，可编辑/重生成/删除）
   红线：不动 mock 系列 / speaking 系列 / data.js / callRelay；纯前端 + 现有 DeepSeek relay。
   🚨 10/4 13:43 P0（她报「出的题跟题库无关、跟上个赛季我自己弄的素材库相关、问的根本不是题目」）：
       ① 旧答案 prefill 已整段删除 → 新卡一律从零出（旧答案全量进 _legacy，页面有常驻入口可查）
       ② SYS_PLAN 加「title 必须是能直接开口的疑问句」硬规则 + 前端 ensureQuestionTitle 兜底
       ③ 卡片数 4~8 → 10~14（覆盖 55 道 P2 要够密）
       ④ P1 只给人设卡用，出题纯 P2 —— getBankP2List 保持只筛 P2，这是她的原话口径 */
(function(){
  const STORE_KEY = 'ielts_materials_v1';
  /* 🚨 10/4 14:45 P0 第二次：出题算法改版后，**旧 plan 会一直赖着不走**。
     原判断只有 `plan.bankVersion !== DATA.speakingVersion`（换季才提示）—— 但 14:00 这次改的是
     **出题算法**（删旧答案 prefill / 卡片数 4~8→10~14 / title 必须是问句），题库版本没变（都 v15），
     于是 `store.plan` 里那 8 张旧卡永远被当成有效结果渲染，她点了新按钮也一样看到旧内容
     （截图实证：标题「和同桌男友从认识到一起」、正文「同桌变成男友」全是上赛季素材）。
     修法：plan 里写 **独立的算法版本号 PLAN_ALGO**，与题库版本**独立判断**——
     algo 变了就弹强制重出提示，且旧 plan 直接判定为不可用。 */
  const PLAN_ALGO = 2;   // 1 = 旧算法（含 prefill 污染）；2 = 14:45 修复后的算法
  const CANON = ['喜欢的城市','水边的地方','难忘的旅行','常在一起的人','户外活动','你拍的照片','让你放松的事','家人','朋友','敬佩的人','帮助者','让我骄傲的人','学会的技能','克服的困难','目标','压力','习惯改变','搬家','电子设备','工具','礼物','离不开的东西','爱好','视频','网上学的','改观的事','喜欢的节目','书','电影','歌','诗','故事','网站','衣服','贵的东西','珍藏','法律','规则','传统','习俗','改变','分歧','犯错','投诉','道歉','尴尬','挑战'];

  /* ===== 平台自带万用人设（10/2 她拍板：想不出自己的人设就用这些）=====
     设计口径：全部写成「任何 P1/P2/P3 题都能往上套」的通用底子，不含任何真实个人信息。
     每条的 text 内含三个角度（性格 / 成长背景 / 身份标签）——正是 P1 答题骨架 DPF 里的 P 环要用的三样，
     考生点一下填进人设卡后，AI 辅助取素材时能直接拆出这三样来铺回答。
     她后续会喂一批好用的万用人设 —— 往这个数组里加一条即可，UI 与按钮零改动。 */
  const PERSONA_PRESETS = [
    { name:'大学生', text:'在校大学生，城市里读书，成绩中等偏上。性格偏慢热但熟人面前话很多，属于好奇、愿意尝试新事的类型。成长中家里给的空间比较大，习惯自己安排时间。身份是一个普通在校大学生。', fit:'校园日常、朋友、学习安排、便宜好用的东西、年轻人爱好' },
    { name:'考研/留学党', text:'正在集中备考的学生，每天大部分时间在自习室和图书馆。性格安静、自律，靠反复练习积累信心，不太擅长主动跟陌生人搭话。成长中习惯了靠成绩衡量自己，家里也支持但期望较高。身份是一个备考中的学生。', fit:'学习习惯、时间安排、压力、独自坚持、图书馆与住处' },
    { name:'刚工作的年轻人', text:'毕业没几年，在一线城市上班，做需要天天跟人打交道的工作。性格随和但有点社恐，熟起来话很多。成长中从老家到城市独立生活，所以很在意归属感。身份是一个刚工作不久的年轻人。', fit:'通勤、工作与同事、租房、朋友聚会、周末怎么过' },
    { name:'独居自由职业', text:'一个人住，做自由职业/远程工作。性格安静独立，时间自由但作息不规律，习惯一个人吃饭和散步。成长中养成了一个人也能把日子过好的能力，最近在学做饭。身份是一个独居的自由职业者。', fit:'在家做饭、独处习惯、自由与不自律、城市生活、社区与宠物' },
    { name:'爱旅行的人', text:'喜欢旅行，每年至少出门两三次。性格开朗爱分享，习惯提前做攻略、住青旅民宿。成长中家里常带出去玩，对不同地方的人情最有兴趣。身份是一个把旅行当习惯的人。', fit:'景点、拍照、路上遇到的人、当地食物、行程与预算' },
    { name:'爱运动的年轻人', text:'保持规律运动，每周会跑两三次步或者去健身房。性格有毅力、喜欢挑战自己，朋友不多但一起运动的关系都很铁。成长中因为体测不达标开始跑步，久了变成习惯。身份是一个坚持运动的人。', fit:'运动习惯、健身房与跑鞋、比赛、结伴运动、身心状态' },
    { name:'爱看剧/看书的人', text:'下班后主要在家看剧、看书，最近迷上一部剧。性格细腻、观点不算极端但愿意讲清楚理由，习惯边看边在社交平台写短评。成长中受母亲影响养成了阅读习惯。身份是一个内容爱好者。', fit:'追剧、书与电影、网上看到的内容、推荐给朋友、独处夜晚' },
    { name:'养宠物的人', text:'养了一只猫（狗），每天固定时间照顾它。性格耐心、喜欢安静，比较在意家里的整洁。成长中一个人住久了觉得需要伴，最近几年一直在养。身份是一个宠物主人。', fit:'养宠、花钱、照顾、出行安排、邻里与独处' }
  ];

  /* 已降级（design/86）：静态问卷仅作离线兜底参考，正常问卷由 SYS_PLAN 按当季题库动态生成；
     正常路径不再渲染 QUESTIONS。deepDigCoverage 仍读旧字符串答案作辅助上下文（兼容老数据）。 */
  const QUESTIONS = [
    /* 10/2 她拍板：标题只写「人设卡」，不要「一句话介绍你自己」这种一句话介绍式标题；
       也不要在 hint 里举例子（原 hint 带「例：杭州，大三计算机…」被她明确否掉），
       举例职责交给下面的 mat-persona-note 说明段。 */
    { id:'A',  group:'persona', required:true,  title:'先说说你自己', hint:'尽可能多写一些真实细节，之后的题目会围绕你的生活来出。',
      ph:'你的城市、专业或工作、兴趣爱好、日常习惯……' },
    { id:'B1', group:'core', required:true,  title:'一次你和某个重要的人一起做的事 / 外出', hint:'写全：和谁 / 什么时候 / 去哪 / 具体做了什么 / 一个当时看到的细节 / 当时感受。例：去年八月和男友去厦门，鼓浪屿沙滩边吃现做的海蛎煎，晚上海边散步看对岸灯火，觉得很踏实。' },
    { id:'B2', group:'core', required:true,  title:'一件你学会 / 克服 / 坚持的事', hint:'写全：学什么 / 难在哪 / 怎么熬过来的 / 现在做得怎样 / 感受。例：备考雅思练口语，一开始开口就卡，每天用 AI 对话半小时，两个月后能说满 2 分钟，很有成就感。' },
    { id:'B3', group:'core', required:true,  title:'一个每天用或离不开的东西 / 日常爱好', hint:'写全：是什么 / 什么时候开始用 / 每天怎么用 / 一个具体场景 / 为什么离不开。例：笔记本电脑，学代码写作业全靠它，每天背单词软件刷 20 分钟，屏幕边贴着便利贴。' },
    { id:'B4', group:'core', required:true,  title:'一个在网上看到、让你改观或感兴趣的内容', hint:'写全：在哪看到 / 讲了什么 / 一个具体画面或细节 / 为什么打动你。例：B站看UP主讲间隔背单词法，照做两周记住了一直忘的词，才发现方法比硬背重要。' },
    { id:'B5', group:'core', required:true,  title:'一个对你重要的地方 / 一次印象深的经历', hint:'写全：什么地方 / 什么时候去或常去 / 在那做什么 / 一个细节 / 为什么重要。例：外婆家的老院子，夏天在葡萄架下写作业，她摇着蒲扇讲故事，现在想起来很安心。' },
    { id:'C1', group:'extra', required:false, title:'一本喜欢的书 / 一部电影', hint:'写全：名字 / 讲什么 / 印象最深的画面 / 感受（选填，当季相关：包含动物的故事或书 / 最不喜欢的电影）。' },
    { id:'C2', group:'extra', required:false, title:'一件想攒钱买的物品 / 常用的电子产品', hint:'写全：是什么 / 大概多少钱 / 为什么想要 / 买来做什么（选填，当季相关：攒钱买想要物品 / 电子设备）。' },
    { id:'C3', group:'extra', required:false, title:'一条你知道 / 想颁布的规则或法律', hint:'写全：内容 / 从哪知道 / 你怎么看 / 对生活的影响（选填，当季相关：想颁布的新法律 / 保护环境的法律）。' },
    { id:'C4', group:'extra', required:false, title:'一次遇到麻烦 / 改变主意的经历', hint:'写全：出了什么事 / 怎么应对 / 结果 / 感受（选填，当季相关：遇到的科技问题 / 近期改变的计划）。' }
  ];

  const SYS_MAT = '你是雅思口语「串题素材」整理教练。考生会给你人设 + 一堆素材文字；这些文字可能是「一段段真实生活经历」，也可能是「结构化背诵卡 / 固定句式 / 万能素材」，或两者混合。本提示词对任何用户、任何粘贴内容通用，按语义理解，不要依赖某个人特有的字眼。\n'
  + '【最高目标】把能反复使用的素材尽量合并到一起，用「尽可能少」的可复用故事 / 卡，串住「尽可能多」的当季 P2 题。能合并就合并，不必为了篇幅或数量拆开；宁可一张卡长一点、元素多一点，也不要切成很多张单薄的卡。\n'
  + '【不设硬限制】本任务**不限制词数、不限制句子长短、不限制故事 / 卡片个数、不限制万能句句数、不限制骨架句数、不设字数硬顶**。下面任何带具体数字的说法都只是「够用即可」的参考，绝不是必须达到的下限或不得超过的上限；一切以「能重复利用、尽可能少的故事串住尽可能多的题」为准。\n'
  + '【输入类型识别（通用，按语义认，不按固定字眼）】\n'
  + '· A 生活经历：中文 / 英文的一段段真实经历 → 按自然相关性（时间相连 / 同一人物 / 同一地点 / 因果关系，至少其一）合并成连贯可背的英文故事；关联弱的不要硬缝。\n'
  + '· B 结构化背诵卡：出现「固定句式 / 万能素材 / 开口句 / 人设 / P1 / P2 / 骨架 / 铁律」等分组，或句子里有 { } 花括号占位，或带中文逻辑链（用 — / 破折号 / 序号串接的短语），或写明「照背 / 不换词 / 只换中间细节 / 一个词没换 / 不新造句型」等约束——都按这一类处理；各用户措辞不同，按语义判断即可。处理口径：\n'
  + '   1) { } 里是「要换的词」，其余英文是**要照背的原句**：一字不改、不改词、不重组语序、不缩写、不翻译、不补连接词、不续写新情节；{ } 占位（里面可能是中文提示）原样保留，不算违规中文字符。\n'
  + '   2) 中文是思路 / 逻辑链 / 用法 / 铁律说明：默认放进 logicZh 或 note，不要塞进英文 storyEn；storyEn 只放应照背的英文原句（含 { }）。\n'
  + '   2b) 例外（通用，按语义认）：若素材自己写明「把中文思路按我给的句型翻成能背的英文 / 标了译 / 不用等我说」之类的要求，就按素材里**现成的固定句式**把那些中文思路翻成英文放进 storyEn——只替换 { } 里的词、不加新情节、不新造句型，并在 logicZh 记一句「由中文思路按原句型译出」。素材没这么要求的，仍按 2) 处理。\n'
  + '   3) 「铁律 / 不换她的词 / 照背 / 只换中间的细节和时间 / 时态别滑 / 不新造句型」等是硬约束，严格遵守。\n'
  + '   4) 把能反复用的句子按主题 / 人设 / 故事归到**尽可能少**的卡里：一张卡 = 一组能一起背、一起串题的原句集合；段标签（如「导入第 N 段」）只是来源标记，不是分卡依据，能合并的都并进同一批卡，别按段拆成很多张。\n'
  + '   5) 不要把这些原句改写成「连贯小故事」、不要编造素材里没有的事实 / 人物 / 地点 / 事件。\n'
  + '· 两种输入可能混在一起，逐段按语义判断，不要求全文同一种。\n'
  + '规则：\n'
  + '1. 素材里每一段关键内容都要纳入某一张卡，不得遗漏（分到哪张卡由可复用性 / 自然相关性决定）；事实不编造。生活经历里的人称一律视作考生本人。\n'
  + '2. 每张卡含 title / storyEn / logicZh / spineEn / goldenEn / coverage，schema 一字不变：\n'
  + '   · title：标题。\n'
  + '   · storyEn：生活经历＝连贯可背的英文故事；结构化背诵卡＝应照背的英文原句整合（含 { } 占位），逐字保留、不改写。除 { } 占位外不要出现中文字符。\n'
  + '   · logicZh：中文逻辑链 / 思路说明 / 铁律，用 — 串接，越长越细越好。\n'
  + '   · spineEn：从 storyEn 逐字摘若干完整原句的数组，没有就给空数组 []。\n'
  + '   · goldenEn：从 storyEn 逐字挑几句最通用的句子组成的数组，没有就给空数组 []。\n'
  + '   · coverage：能套的当季 P2 题数组。\n'
  + '3. 只有在必须新写过渡句时才避开 ' + window.FORBIDDEN_WORDS.join(' / ') + ' 等生僻词；用户原句一律照背、不受此限。生活经历里的中文词要译成简单英文（如 考研→the postgraduate exam）。\n'
  + '4. coverage 每个元素：{"topic":"题名","fit":"natural|loose","bridgeEn":"1 句英文点题句","note":"中文一句怎么套"}。topic 必须**逐字取自下方【P2 题库对照清单】里的题目名**（这是考生网站当季真实题库），严禁自创题名、严禁清单外的名字。bridgeEn 是把这张卡嫁接到该题、考场可直接念的英文点题句，1 句即可。\n'
  + '4.1 **覆盖宁多勿漏、默认＝能串（对应最高目标「串住尽可能多的题」）**：把清单全量扫一遍。判断标准不是「卡里有没有讲到这道题」，而是「考场上把这张卡的内容讲出来、加一两句过渡，能不能自然引到这道题」——稍微搭边就算能串（loose），拿不准也按 loose 列上，只有加一句都圆不上的才不列。人 / 地点 / 物品 / 事件 / 见闻与感受都能各自辐射一批题；抽象 / 观点类题（想颁布的法律、规则、改变、传统、挑战、重要的事……）只要这张卡能自然生出一个想法，也按 loose 列上，note 写清过渡怎么讲。\n'
  + '4.2 合并取舍以「让一张卡能辐射最多题」为准：尽量让一张卡同时含人物 + 地点 + 物品 / 食物 + 事件 + 见闻感受；能自然嵌进主线的句子就并进去（半句带过也行），不要为了「主题纯粹」把能合并的拆出去。\n'
  + '5. 不要产出 keyword 骨架 / 多切面列表；给成段的、能直接背的英文（生活经历＝连贯故事；结构化卡＝原句整合）。\n'
  + '5.1 覆盖率自检：coverageRate = 被 coverage 覆盖的题数 / 题库总题数（0~1 小数），尽量高即可；确实有大块素材没被利用时才另起一张卡补覆盖，严禁为凑覆盖率把不相关内容硬并。\n'
  + '【P2 题库对照清单】\n{BANK_P2_LIST}\n'
  + '输出严格 JSON：{"stories":[{"title":"","storyEn":"","spineEn":[],"goldenEn":[],"logicZh":"","coverage":[{"topic":"","fit":"","bridgeEn":"","note":""}]}],"coverageRate":0.9}，不要任何解释文字。';

  const SYS_PERSONA = '你是雅思口语人设分析师。根据用户一句话自我介绍，提取人设锚点，用于保证 Part 3 回答一致性。输出严格 JSON：{"persona":{"city":"城市","identity":"身份/专业或工作","values":["价值观1","价值观2"],"traits":["性格特点1","性格特点2"]}}';

  /* design/89 SYS_PLAN：动态问卷规划——真题锚定 + 独白答题 + 追问可选（design/86 漏斗版改版）。
     换季后题库清单变化，问卷必须重新生成；严禁拿本常量当「写死的问卷」。
     anchor 的 promptEn/req 由前端从题库取真值回填（AI 只出逐字 topic，防编造原题）。 */
  const SYS_PLAN = '你是雅思口语素材规划师。考生会给你【当季真实 P2 题库全量清单】（网站当季真实考题；换季后清单会变化，你的问卷必须只针对当前清单）。考生基础弱、记忆提取困难：面对抽象问题想不起具体事情。你的任务：在考生动笔前，先分析题库，设计一份「真题锚定、问题最少、以独白作答」的经历问卷。\n'
    + '\n'
    + '⚠️ **这是纯 P2 任务**：清单里全是 P2 题，一道 P1 题都没有。不要提 P1、不要按 P1 的话题结构组织问题。\n'
    + '工作方法：\n'
    + '1. 逐题通读清单，把「能被同一段真实生活经历辐射覆盖」的题目归为一组——判断标准：考场上把这段经历原样讲出来、再加一两句过渡就能引到该题。人物/地点/物品/事件/见闻感受五类元素齐全的一段日常经历是万能辐射源（例：一次和朋友的短途旅行，可同时辐射人物、地点、事件、照片、拥挤的地方、特别场合的食物、天气、一次散步、环保观点等）。\n'
    + '2. 每张问题卡必须锚定当季真题：从清单里挑 1~2 道题绑定本卡（能被同一段经历覆盖的两道题合并绑一卡），放进 anchor 数组，topic 逐字取自清单题名。答题即练题：考生答完这张卡，锚定真题的素材就备好了。\n'
    + '3. 卡片数量：**10~14 张**（这是硬要求，不是建议）。题少就说明没吃透题库。判断标准：把清单逐题过一遍，每道题都问自己「这段经历能不能自然引到它」——能归到某张卡就算这张卡覆盖了，**宁可多切几张薄卡，也不要几张大卡漏掉半份题库**。每张卡宁可只锚 1 道题。目标覆盖率（被 topics 覆盖的题 / 清单总题数）≥0.9；达不到就靠多切几张卡、增强卡片元素覆盖，绝不是减少卡片数。\n'
    + '4. 每张卡对应一个具体、单一的经历主题，必须是学生或刚工作的年轻人真实生活里一定有的素材（如：最近一次和朋友出门 / 一件硬学会的事 / 每天离不开的东西 / 最近在网上刷到的内容 / 一个有画面的地方 / 由经历引出的一个观点）。严禁抽象主题、需要编造或需要专业背景的主题。\n'
    + '5. 🔴 **title 必须是一个可以直接开口回答的疑问句，不是主题标签**。这是硬要求：\n'
    + '   ✗ 错（主题标签，学员看着不知道要说什么）：「和同桌男友一起学语言、一起玩的经历」「边做项目边自学网页设计」「一个对穿搭有自己坚持的人」\n'
    + '   ✓ 对（能直接开口问的问题）：「你有没有过一个关系特别好的同桌？后来变成男女朋友了吗？」「你学过什么技能是硬啃下来的？最难的是哪一段？」\n'
    + '   自检：把 title 念给一个没读过卡片内容的人听，他应该能**不猜**就开始讲。带「的经历」「的人」「的一段」结尾的一律不合格，必须改写成疑问句或明显的口语提问。\n'
    + '6. 答题形态=独白为主：每张卡只给一个大独白框（type:"mono"），考生用中文口语把这段经历完整讲一遍（什么时候、和谁、发生了什么、细节、感受），越具体越好。严禁把大独白拆成一串小问题当主体、严禁连环追问式提问。\n'
    + '7. 每张卡另附 2~3 个可选「追问题」（followups，沿用小问 schema），全部 "optional":true，只给答得短或想被引导的考生展开用：\n'
    + '   ① 只用 text 或 choice 类型，严禁 yesno 门问题、严禁存在性问题；\n'
    + '   ② 每问只提取一个事实（时间 / 人物地点 / 细节 / 感受），严禁连环问；严禁「说说 / 讲讲 / 描述 / 谈谈 / 你觉得」这类自由开放措辞；\n'
    + '   ③ choice 必须给 2~6 个具体、口语化的选项，并以「其他」为固定末项（选中后允许考生自填）；multi 题用 "multi":true；\n'
    + '   ④ 细节、感受类 followup 也一律 "optional":true（全部选填）。\n'
    + '8. 每张卡给 topics（该卡预期覆盖的题，逐字取自清单，宁多勿漏，拿不准也列上）和 reason（一句中文，说明为什么问这段、能覆盖什么类别；**不要在 reason 里写具体题名**）。\n'
    + '9. 若考生提供了人设，主题与选项要贴合其身份：学生围绕学校/考试/同学/宿舍，工作者围绕职场/通勤/同事。\n'
    + '\n'
    + '输出严格 JSON，不要任何解释文字：\n'
    + '{"cards":[{"id":"q1","type":"mono","title":"能直接开口回答的疑问句","anchor":[{"topic":"逐字题名1"},{"topic":"逐字题名2"}],"reason":"一句中文说明","topics":["逐字题名1","逐字题名2"],"followups":[{"k":"when","type":"text","optional":true,"label":"单一事实小问","ph":"填写示例"},{"k":"pick","type":"choice","optional":true,"multi":true,"label":"挑你记得的","options":["具体选项1","具体选项2","其他"]}]}]}';

  /* === 当季 P2 题库动态提取（P0：替代写死的 CANON 旧季快照）===
     每次生成/追问都以 DATA.speaking 真实题库为准（换季后自动跟随）；
     题库缺失时才回退 CANON 静态表（离线/异常兜底）。 */
  function getBankP2List(){
    const arr = (DATA.speaking || []).filter(s => s && s.type === 'P2');
    if(!arr.length) return null;
    return arr.map(s => ({
      title: s.titleZh || s.titleEn || '',
      promptEn: s.promptEn || '',
      req: (s.youShouldSay || []).slice(0, 3).join('；'),
      reqArr: (s.youShouldSay || []).slice(0, 3)
    })).filter(b => b.title);
  }
  function buildSysMat(){
    const bank = getBankP2List();
    const listStr = bank
      ? bank.map(b => b.title + (b.req ? '（要点：' + b.req + '）' : '')).join('\n')
      : CANON.join('、');
    return SYS_MAT.replace('{BANK_P2_LIST}', listStr);
  }

  let store = loadStore();
  let mode = 'q';
  let editing = -1;   // 当前正在「更改」编辑的素材卡下标；-1 表示无
  /* MAT-BULK-EDIT-1（她 10-29 原话「我刚刚一次性加太多进去，删也删不完，太多了，删不过来」）：
     批量删除的选中集与确认态。选中集存 **id** 不是下标 —— 删一批后下标会整体前移，
     存下标会错删；老数据可能没 id（只有生成时补过），进批量前先补齐（ensureMatIds）。 */
  let bulkMode = false;
  let bulkSel = new Set();
  let bulkArmed = false;
  let shortWarned = false;   // P2：质检软门槛——短答案警告只弹一次，之后点生成直接放行
  let planLoading = false;   // design/86：动态问卷规划中（渲染 loading 态，防重复点击）
  let planDone = false;      // 本轮 doPlan 是否真的出了可用问题卡（工作台据此决定能否进第 2 步）
  let planError = '';        // 本轮失败原因（工作台显示持久提示与重试入口）
  window.matPlanStatus = () => ({ ok: planDone, error: planError, loading: planLoading, freeMode: !!freeMode });
  let freeMode = false;      // design/86：规划失败兜底——自由填写模式（不依赖 plan 也能生成）

  /* ===== 换季判定（10/6）=====
     判据从 bankVersion 换成「季节」：bankVersion 每次改题库都会 +1（频次调整、加几道题也算），
     拿它当「素材题族映射是否失效」的判据 → 每次小更新都弹黄框，很烦（她原话）。
     真正的失效只发生在**整季换题库**（题族整批重排）。
     ⚠️ 老数据没有 bankSeason 字段 → 一律视为「本季」（下面的回填会静默补齐），
        绝不能因为这次上线让她的老素材突然弹一次框。 */
  function bankSeasonNow(){
    return (typeof SPEAKING_BANK_SEASON !== 'undefined' && SPEAKING_BANK_SEASON) ? SPEAKING_BANK_SEASON : '';
  }
  function isSeasonStale(rec){
    const now = bankSeasonNow();
    if(!now) return false;            // 拿不到季节常量 → 不打扰她
    const s = rec && rec.bankSeason;
    if(!s) return false;              // 老数据：没季节字段 = 本季（由回填补齐）
    return s !== now;
  }
  /* 老数据回填：把当前季节补进 store / plan，**只补内存、不弹任何提示**。
     ⚠️ 必须挂在 loadStore() 里，不能只挂 init() ——
        materials.html 的首屏渲染走的是文件末尾那个 `ready(() => { store = loadStore(); … })` 块，
        **它根本不调 init()**（init() 只有云同步合并后的 mergeRender 才会调）。
        我第一版只加在 init()，探针实测 bankSeason 永远补不上（老数据 A 场景假 FAIL）。 */
  /* ⚠️ 别写成 let —— 本文件是 IIFE，函数声明会提升但 let 不会；
     init() 由口语页懒加载随时调起，早于这行的初始化就会报
     「Cannot access '_seasonBackfilled' before initialization」（4-3/4-4 踩过同一个坑）。
     改成挂在 window 上的小读写函数，函数提升，随便什么顺序都安全。 */
  function _seasonBackfilledGet(){ return !!window.__matSeasonBackfilled; }
  function _seasonBackfilledSet(v){ window.__matSeasonBackfilled = !!v; }
  function backfillSeason(s){
    const now = bankSeasonNow();
    if(!now || !s) return false;
    let changed = false;
    if(!s.bankSeason){ s.bankSeason = now; changed = true; }
    if(s.plan && !s.plan.bankSeason){ s.plan.bankSeason = now; changed = true; }
    if(changed) _seasonBackfilledSet(true);
    return changed;
  }

  function loadStore(){
    if(DATA.materials && typeof DATA.materials === 'object'){
      const s = DATA.materials; s.answers = s.answers || {};
      // design/86 新结构：cards（动态卡答案）/ customEn（现成英文素材）/ _legacy（旧答案留底）。
      // 旧的 gaps/followups/uncovered 字段不再初始化也不再消费（老数据静默兼容，严禁删用户数据）。
      s.answers.extraMore = s.answers.extraMore || [];
      s.answers.cards = s.answers.cards || {};
      s.answers.customEn = s.answers.customEn || [];
      s.answers._legacy = s.answers._legacy || {};
      s.materials = s.materials || []; s.deletedIds = s.deletedIds || [];
      backfillSeason(s);          // 10/6：老数据补季节字段（不弹框，见 backfillSeason 注释）
      return s;
    }
    // 一次性迁移：旧 localStorage 数据导入 DATA（此后走云同步）
    try{
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if(s && typeof s === 'object'){
        s.answers = s.answers || {};
        s.answers.extraMore = s.answers.extraMore || [];
        s.answers.cards = s.answers.cards || {};
        s.answers.customEn = s.answers.customEn || [];
        s.answers._legacy = s.answers._legacy || {};
        s.materials = s.materials || []; s.deletedIds = s.deletedIds || [];
        backfillSeason(s);
        DATA.materials = s; return s;
      }
    }catch(_){}
    return { persona:null, materials:[], deletedIds:[], answers:{ extraMore:[], cards:{}, customEn:[], _legacy:{} } };
  }
  function saveStore(){
    // epoch 必须打在「即将写入的 store」上（与口语页旧内嵌版对齐的修复）：
    // 新用户首次 loadStore() 返回尚未挂到 DATA.materials 的新对象，若把 epoch 打在
    // DATA.materials 上再整体替换，首次保存的素材没有 epoch → 云端合并不走
    // 「较新端整体替换」分支，会出现「删了又并回来」。
    if(store && typeof store === 'object') store.materialsEpoch = Date.now();
    DATA.materials = store; hubSave();
  }
  function ans(id){ return (store.answers[id] || '').trim(); }

  /* 渲染容器双适配：materials.html 用 #matRoot；口语页 MAT tab 用 #matView */
  function rootEl(){ return $('#matRoot') || $('#sptMatLegacy') || $('#matView'); }
  function init(){
    store = loadStore();
    // 10/6：老素材没有 bankSeason → 静默补成当前季节（**不弹框**），补完存一次盘
    if(_seasonBackfilledGet()) saveStore();
    // 9/19 事故自愈：旧版曾把 AI 失败的占位卡（storyEn 空、logicZh=问卷原话、_fallback:true）当素材保存。
    // 若素材集 100% 为占位卡 → 清空回问卷态（内容全由问卷答案可再生，零损失）；
    // saveStore 会打新 materialsEpoch，云端旧垃圾批次按「较新端整体替换」被覆盖，不会并回。
    if(store.materials.length && store.materials.every(m => m && m._fallback)){
      store.materials = [];
      if(store.persona && store.persona._fallback) store.persona = null;
      saveStore();
    }
    mode = restoreMode();
    render();
  }

  /* 视图态恢复：问卷填到一半被整页刷新（SW 更新/手动刷新）打回列表 = 她反馈的打断之一。
     问卷态记入 sessionStorage；有 plan 时刷新后自动回到问卷（答案都在 DATA.materials.answers，零丢失）。 */
  function restoreMode(){
    let saved = null;
    try{ saved = sessionStorage.getItem('hub_mat_mode'); }catch(e){}
    if(saved === 'q' && store.plan && Array.isArray(store.plan.cards) && store.plan.cards.length) return 'q';
    return store.materials.length ? 'result' : 'q';
  }


  /* ═══ MAT-INTRO-1（10-25）：首次进入的引导屏 ═══
     她 15:0x「串题引导可以通过」+「会员专属的生成按钮要设计好」。
     🔴 触发：没有素材卡（store.materials 为空）且本会话没点过「跳进流程」。
     🔴 当季 P2 卡数从 DATA.speaking 里数（不写死）；故事数与单卡覆盖题数不写死上限。
     🔴 价格不写死：从 window.Pricing.VIP_PLANS 读，读不到就整段不显示（宁可不显示也不编价格）。 */
  var MI_INTRO_HTML = `
  <div id="introView">
    <div class="mi-hero">
      <div class="mi-k">雅思口语 P2 · 当季题库</div>
      <h2>P2 有 __MI_P2__ 道题卡，一道一道准备，永远准备不完</h2>
      <p>把自己的经历写成几个故事，考场原样讲出来，加一句过渡就能接很多题。<b>不用背 __MI_P2__ 篇范文</b>。</p>
      <div class="mi-nums">
        <div class="mi-it"><b>__MI_P2__</b><span>当季 P2 题卡</span></div>
      </div>
    </div>

    <div class="mi-pain">
      <div class="mi-col mi-old">
        <h3>老办法 <span class="mi-tag">一道一准备</span></h3>
        <ul>
          <li>__MI_P2__ 道题 = __MI_P2__ 篇素材，写一半就放弃</li>
          <li>换个问法就接不上</li>
          <li>考场现场编，一紧张只剩 and</li>
        </ul>
      </div>
      <div class="mi-col mi-new">
        <h3>串题 <span class="mi-tag">一次准备，反复接题</span></h3>
        <ul>
          <li>只写几个真实故事，写一次就完</li>
          <li>一个故事能接一大类题</li>
          <li>考场加一句过渡就接上</li>
        </ul>
      </div>
    </div>

    <div class="mi-card">
      <p style="margin:0 0 12px;font-size:15px;font-weight:750">这套流程为什么高效</p>
      <div class="mi-how">
        <div class="mi-step"><div class="mi-n">1</div><b>写你的经历</b><span>14 个问题问你的生活，中文随便写。</span></div>
        <div class="mi-step"><div class="mi-n">2</div><b>AI 对照题库</b><span>读本站当季真题库，问的就是你会抽到的。</span></div>
        <div class="mi-step"><div class="mi-n">3</div><b>合成故事</b><span>合成几个 130~180 词英文故事，带背诵骨架。</span></div>
        <div class="mi-step"><div class="mi-n">4</div><b>算出接题</b><span>标出每张卡能串几道题 + 一句点题句。</span></div>
      </div>
      <div class="mi-note" style="background:var(--line2);border-radius:var(--r-sm);padding:10px 13px;font-size:12.5px;color:var(--ink2);line-height:1.7;margin-top:12px">
        <b>核心口径：宁多勿漏。</b>看「故事能不能自然引到这道题」，每张卡能接多少题以当季题库实际覆盖为准。
      </div>
    </div>

    <div class="mi-vip-bar">
      <span class="mi-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:17px;height:17px"><path d="M6 3h12l4 6-10 12L2 9z"></path><path d="M2 9h20M9.5 9 12 3l2.5 6M12 21 9.5 9M12 21l2.5-12"></path></svg></span>
      <span class="mi-tx"><b>生成串题卡是会员功能</b>　这一步要让 AI 通读当季题库、再读你 14 段经历、合成故事并逐题算覆盖，一次消耗大量算力。价格见下方，开通后整套素材生成每月 5 次，7 天卡 1 次。</span>
      <span class="mi-price">__MI_PRICE__</span>
      <button class="mi-btn mi-btn-p" id="goVip">看看会员</button>
    </div>

    <div class="mi-card" style="margin-top:14px;text-align:center">
      <button class="mi-btn mi-btn-p mi-btn-lg" id="startGen">生成我的串题卡</button>
      <p class="mi-muted" style="font-size:12.5px;margin:10px 0 0">先填 14 个中文问题（约 15 分钟）→ AI 合成 → 得到可背故事卡</p>
      <div class="mi-has">已经有素材卡了？<a href="javascript:void(0)" id="backRes">回到我的素材 →</a></div>
    </div>
  </div>`;

  /* SHELL-UNIFY-1119：素材页专属引导屏。只挂 #matRoot，口语页 MAT tab 仍用旧模板。 */
  var MAT_INTRO_HTML = `
  <div id="introView" class="su-mat-intro">
    <header class="su-page-head">
      <div class="su-head-row">
        <div>
          <div class="su-kicker">Speaking · Material library</div>
          <h1>一套素材，接住当季大半题卡</h1>
          <p>把真实经历写成几个故事，AI 按当季 P2 题库逐题算覆盖。下次遇到新题，加一句过渡就能接上，不用为每道题重写一篇。</p>
        </div>
        <div class="su-head-aside">
          <span class="su-tag green">当季 __MI_P2__ 道 P2 题卡</span>
        </div>
      </div>
    </header>

    <div class="su-steps">
      <div class="su-step"><span class="n">1</span><span class="tx"><b>写经历</b><span>14 个中文问题，约 15 分钟</span></span></div>
      <div class="su-step"><span class="n">2</span><span class="tx"><b>对照题库</b><span>只读本站当季 P2 真题</span></span></div>
      <div class="su-step"><span class="n">3</span><span class="tx"><b>合成故事</b><span>几个可背英文故事 + 骨架</span></span></div>
      <div class="su-step"><span class="n">4</span><span class="tx"><b>算覆盖</b><span>每张卡能接几道题</span></span></div>
    </div>

    <div class="su-mat-grid">
      <div class="su-mat-left">
        <section class="su-card">
          <div class="su-label">Why it works</div>
          <h2 style="margin-top:5px">不是背 __MI_P2__ 篇范文，是准备几个能反复用的故事</h2>
          <p class="su-note">P2 题卡一直在换，但你的真实经历没变。把经历讲清楚，再用一句过渡把它引到题目上，比临时编一篇稳得多。</p>
          <div class="su-compare">
            <div class="su-compare-col old">
              <h3>老办法 · 一道一准备</h3>
              <p>__MI_P2__ 道题 = __MI_P2__ 篇素材，写一半就放弃；换个问法接不上；考场一紧张只剩 and。</p>
            </div>
            <div class="su-compare-col new">
              <h3>串题 · 一次准备</h3>
              <p>只写几个真实故事；一个故事接一大类题；考场加一句过渡就能接上。覆盖以当季题库实际为准，宁多勿漏。</p>
            </div>
          </div>
        </section>

        <section class="su-card">
          <div class="su-label">How it works</div>
          <h2 style="margin-top:5px;font-size:22px">生成之后你会得到什么</h2>
          <div class="su-grid-2" style="margin-top:14px">
            <div class="su-step" style="min-height:104px"><span class="n">A</span><span class="tx"><b>可背故事卡</b><span>中文逻辑 + 英文正文 + 背诵骨架，按你的真实经历写，不是模板范文。</span></span></div>
            <div class="su-step" style="min-height:104px"><span class="n">B</span><span class="tx"><b>每张卡的适用题</b><span>标出这张卡能接哪些当季 P2 题，以及一句点题过渡。</span></span></div>
            <div class="su-step" style="min-height:104px"><span class="n">C</span><span class="tx"><b>覆盖统计</b><span>哪些题已经接住、哪些还没覆盖，一眼看清下一步补什么。</span></span></div>
            <div class="su-step" style="min-height:104px"><span class="n">D</span><span class="tx"><b>可编辑素材库</b><span>生成后还能逐张改、导入新经历、重新算覆盖。</span></span></div>
          </div>
        </section>
      </div>

      <aside class="su-card dark su-mat-right">
        <div class="su-kicker">Membership</div>
        <h2>生成串题卡是会员功能</h2>
        <p>这一步要 AI 通读当季题库、读你的经历、合成故事并逐题算覆盖，一次消耗大量算力。学习功能和素材库永久免费；只有整套生成按会员额度开放。</p>
        <div class="su-action-price"><b>5 次 / 月</b><span>重活额度 · 7 天卡 1 次</span></div>
        <p class="su-muted" style="margin-top:0">具体价格以会员页为准，不在这里写死。</p>
        <div class="su-cta-list">
          <button class="su-btn su-btn-primary" id="startGen" type="button">开始整理我的串题卡 <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg></button>
          <button class="su-btn su-btn-ghost" id="goVip" type="button">先看会员权益 <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>
        </div>
        <p class="su-muted" style="font-size:11px;margin-top:14px">已经有素材卡了？<a href="javascript:void(0)" id="backRes" style="color:var(--su-lime);text-decoration:none;font-weight:700">回到我的素材 →</a></p>
      </aside>
    </div>
    </div>`;

  function matIntroHtml(){
    var h = MAT_INTRO_HTML;
    try{ h = h.replace(/__MI_P2__/g, miCountP2()); }catch(e){}
    return h;
  }

  function miCountP2(){
    try{
      var arr = (typeof DATA !== 'undefined' && Array.isArray(DATA.speaking)) ? DATA.speaking : [];
      var n = arr.filter(function(x){ return x && x.type === 'P2'; }).length;
      return n || 52;   /* 兜底 52：DATA 还没就绪时别显示 0 */
    }catch(e){ return 52; }
  }
  function miPriceText(){
    try{
      var plans = (window.Pricing && window.Pricing.VIP_PLANS) || [];
      if(!plans.length) return '';
      return plans.map(function(p){
        var d = String(p.unit || '').replace(/\s/g, '');
        return d + ' ' + '¥' + p.price;
      }).join(' · ');
    }catch(e){ return ''; }
  }
  function miIntroHtml(){
    /* MAT-INTRO-1：导出工具的加固副本选择器都以 .mi-page 打头（提高特异性压过站点全局规则），
       所以必须包这一层；否则 1:1 基线找不到根节点。 */
    var h = MI_INTRO_HTML;
    /* 题卡数按实测替换（模板里的 __MI_P2__ 只是占位，运行时以 DATA.speaking 为准） */
    try{ h = h.replace(/__MI_P2__/g, miCountP2()); }catch(e){}
    var price = miPriceText();
    if(price){ h = h.replace('__MI_PRICE__', price); }
    else { h = h.replace(/<span class="mi-price">__MI_PRICE__<\/span>/, ''); }
    return '<div class="mi-page">' + h + '</div>';
  }
  /* 引导屏 ↔ 结果态/问卷态 之间切换：引导屏显示时把原容器内容藏起来 */
  function showIntro(root){
    /* 素材页专属新引导；口语页 MAT tab 复用旧 MI_INTRO_HTML，保持原样 */
    root.innerHTML = (root && root.id === 'matRoot') ? matIntroHtml() : miIntroHtml();
    root.__miIntro = true;
    bindIntro(root);
  }
  function bindIntro(root){
    if(root.__miIntroBound) return;
    root.__miIntroBound = true;
    root.addEventListener('click', function(ev){
      var t = ev.target;
      if(!t || !t.closest) return;
      /* 主按钮：进原来的流程（人设卡 → 问卷 → 生成）。不在这里拦会员。 */
      if(t.closest('#startGen')){
        ev.preventDefault();
        root.__miIntro = false;
        try{ sessionStorage.setItem('hub_mat_intro_skip', '1'); }catch(e){}
        mode = store.plan && Array.isArray(store.plan.cards) && store.plan.cards.length ? 'q' : 'q';
        render();
        return;
      }
      /* 「看看会员」→ 现有导航方式（不开新窗口） */
      if(t.closest('#goVip')){
        ev.preventDefault();
        if(typeof hubSoftGo === 'function'){ hubSoftGo('vip.html'); }
        else { location.href = 'vip.html'; }
        return;
      }
      /* 已有素材 → 回结果态 */
      if(t.closest('#backRes')){
        ev.preventDefault();
        root.__miIntro = false;
        mode = 'result';
        render();
        return;
      }
    });
  }
  /* ---------- 渲染分发 ---------- */
  function render(){
    const root = rootEl(); if(!root) return;
    try{ sessionStorage.setItem('hub_mat_mode', mode); }catch(e){}
    /* MAT-INTRO-1：没有素材卡、且本会话没点过「生成我的串题卡」→ 先看引导屏。
       点过之后再 render 就进原流程（引导屏不反复挡路）。 */
    var _skipIntro = false;
    try{ _skipIntro = sessionStorage.getItem('hub_mat_intro_skip') === '1'; }catch(e){}
    if(!store.materials.length && !_skipIntro){
      showIntro(root);
      return;
    }
    root.__miIntro = false;
    if(mode === 'result' && store.materials.length){ renderResults(root); }
    else { renderQuestionnaire(root); }
  }

  /* ---------- 问卷页（design/86 动态漏斗问卷） ---------- */
  function renderQuestionnaire(root){
    /* 规划中：spinner 态 */
    if(planLoading){
      root.innerHTML = '<div class="mat-loading"><div class="mat-spinner"></div>正在分析当季题库、设计你的专属问题…（约 10~20 秒）</div>';
      return;
    }
    const plan = store.plan;
    const bankLive = !!(DATA.speaking && DATA.speaking.length);
    /* 🚨 14:45：旧算法出的 plan 一律判定不可用（与题库版本**独立**判断）。
       14:00 改的是出题算法不是题库 → bankVersion 判断永远为 false → 旧 plan 一直赖着，
       她的截图里「和同桌男友」那张卡就是这么来的。 */
    const _hasPlan = !!(plan && Array.isArray(plan.cards) && plan.cards.length);
    const planAlgo = plan ? (plan.algo || 1) : 0;
    const algoStale = _hasPlan && planAlgo !== PLAN_ALGO;
    const hasPlan = _hasPlan && !algoStale;
    /* 10/4 02:00 题库页 A 版（她 01:10 授权自选，选 A=分区清晰改动最小）
       ① 顶部「mat-intro 绿条」+「mat-why 浅绿块」上下贴着像重复说话 → 合并成一段：
          intro 一行说明 + 「为什么要先填人设？」折叠（点开才展开那 8 行）
       ② 已有素材入口（原 matBackToResult 在下面）提到最顶（她拍板「顶部常驻」） */
    /* 10-23 T-017a：说明条降级成一条薄带（设计稿口径 ≤52px），所以文案压到一行说得完；
       完整版解释在左栏「为什么要先填人设」卡里，这里只留一句「这是什么流程」。 */
    let h = '<div class="mat-intro">先填<b>人设</b>，AI 读<b>当季题库</b>出题，你中文讲一遍，'
      + '再合成长久可复用的<b>串题故事</b>。</div>';
    /* 10-23 T-017a：「为什么要先填人设？」原本挂在这条说明条末尾，折叠体紧贴在下面 ——
       设计稿把整段搬到左栏说明卡里，这里就不留按钮了（同一段话不出现两遍）。
       ⚠️ 下面那个 id="matWhyBody" 的折叠体与它的绑定**原样保留**，
          它们是给老链接/深链接兜底的，删了会让 JS 里的 null 判断多一条。 */
    // ② 已有素材卡入口：提到页面最顶（她 00:57 拍板「顶部常驻」）
    if(store.materials && store.materials.length){
      h += '<div style="margin:-2px 0 10px"><a href="javascript:void(0)" id="matBackToResult" style="color:var(--primary);font-weight:600;font-size:13px">← 查看已有素材卡（' + store.materials.length + ' 张）</a></div>';
    }
    // 「为什么要先填人设」折叠体（原 mat-why 整块内容，收进来）
    h += '<div class="mat-why-fold" id="matWhyBody" hidden><div class="mat-why-l">人设卡是<b>专门用来串题的</b>——它决定后面出的问题贴不贴你、生成的素材像不像你自己。'
      + '写得越具体、越丰富，后面的问题和故事越贴近真实的你。<br>'
      + '接下来你只要<b>按顺序把十几张卡逐个讲一遍</b>，AI 会把答案合成几个故事——'
      + '这些故事考场上加一两句过渡就能接到很多道真题上，<b>不用准备十篇范文</b>。你不需要知道哪道题对应哪张卡，照着问题讲就行。</div></div>';
    /* 🚨 14:45 P0：出题算法改版（旧 plan 含 prefill 污染）→ 顶部强制重出提示。
       与换季提示**并存但优先级更高**：换季只是题库变了，这个是「算法变了」，旧卡一律作废。 */
    if(algoStale){
      h += '<div class="mat-shortwarn mat-algo-stale"><b>这批问题是旧版算法出的</b>（会照着你以前填过的内容问，已经不准了）。'
        + '<div class="mat-shortwarn-actions"><button class="btn btn-primary" id="matReplanBtn">按当前题库重新出题</button>'
        + '<span class="mat-shortwarn-tip">你以前填的内容不会丢，会收进下面的「我以前填过什么」里</span></div></div>';
    }
    // 换季横幅（4.5）：plan 是按旧题库出的 → 提示手动重新出题（不自动重规划，避免打断填写）
    if(hasPlan && bankLive && isSeasonStale(plan)){
      h += '<div class="mat-shortwarn" id="matPlanStale"><b>口语题库已换季</b>，当前问题是按旧题库出的。<div class="mat-shortwarn-actions"><button class="btn btn-primary" id="matReplanBtn">按新题库重新出题</button><span class="mat-shortwarn-tip">会尽量把你已填的答案迁到新问题里</span></div></div>';
    }
    // 离线/题库缺失警示（4.4.3）
    if(hasPlan && plan.isFallback){
      h += '<div class="mat-shortwarn">当前离线或题库缺失，下面的问题基于通用题类生成、不保证是当季题；联网后点「重新分析题库出题」获取对症问题。</div>';
    }
    // 人设卡 A（固定）—— 三步之一
    // 🚨 10/4 13:43 她拍板：人设卡是**专门为 P1 准备的**（P2 能串则串，但主要串 P1）→ 卡上明写。
    h += '<div class="mat-sec-title"><span class="mat-step-n">1</span>人设卡 <span class="tag">必答</span>'
      + '<span class="mat-sec-note" style="font-weight:400;font-size:12.5px;color:var(--text-2,#6b7280);margin-left:8px">主要用来串 P1</span></div>';
    h += qCard('A');
    // 平台自带万用人设：想不出自己的就点一条填进去，之后还能接着改
    h += '<div class="mat-presets"><div class="mat-presets-t">想不出来？先用一个底子，再改成你的。</div>'
      + '<div class="mat-presets-row">'
      + PERSONA_PRESETS.map((p, i) => '<button class="mat-mini" type="button" data-preset="' + i + '"' + (p.fit ? ' title="能撑的题：' + escapeHtml(p.fit) + '"' : '') + '>' + escapeHtml(p.name) + '</button>').join('')
      + '</div></div>';
    // 10/1 UI polish：hasPlan 时按钮降为次级（主操作是下方「生成我的专属素材」）
    h += '<div class="mat-actions"><button class="btn ' + (hasPlan ? 'btn-ghost' : 'btn-primary btn-lg') + '" id="matPlanGen">' + (hasPlan ? '↻ 重新分析题库出题' : '生成我的专属问题') + '</button></div>';

    if(hasPlan){
      const cards = plan.cards;
      const doneN = cards.filter(c => {
        const stc = cardState(c.id);
        return !stc.skipped && hasCardAnswer(c, stc);
      }).length;
      const pct = cards.length ? Math.round(doneN * 100 / cards.length) : 0;
      h += '<div class="mat-sec-title">你的专属经历问题 <span class="tag">' + cards.length + ' 卡 · 按当季题库定制</span></div>'
        + '<div class="mat-prog" id="matQProg">'
          + '<div class="mat-prog-h"><b id="matQProgN">' + doneN + ' / ' + cards.length + '</b>'
          + '<span class="mat-prog-t">已填 · 填完的卡会变绿</span>'
          + '<button type="button" class="mat-mini" id="matQExpand">' + (_matAllOpen ? '全部收起' : '全部展开') + '</button></div>'
          + '<div class="mat-prog-bar"><i id="matQProgBar" style="width:' + pct + '%"></i></div>'
        + '</div>'
        + '<div class="mat-qgrid" id="matQGrid">';
      cards.forEach((c, i) => { h += planCard(c, i + 1); });
      h += '</div>'
        + '<div class="mat-actions"><span class="mat-actbar-t" id="matQLeft">还差 ' + (cards.length - doneN) + ' 张 · 可以只填你最想讲的几张</span></div>';
    } else if(freeMode){
      /* 4.7.1 兜底：规划失败/无 Key 时的自由填写模式（不依赖 plan 也能生成）。
         ⚠️ 14/45：**必须排在 algoStale 前面** —— 出题失败后 plan 仍是 stale 的，
         若 stale 分支在前，freeMode 这段永远执行不到（我第一版就踩了）。 */
      h += '<div class="mat-sec-title">自由填写经历 <span class="tag">至少 1 段</span></div>';
    } else if(algoStale){
      /* 14/45：旧算法的 plan 一律不渲染。**但先把它的答案搬进留底** ——
         否则她点「重新出题」时 answers.cards 被清空，这些内容就真没了（违反「严禁静默丢弃」）。 */
      harvestLegacyFromStalePlan(plan);
      saveStore();
      h += '<div class="mat-empty-tip">下面是按<b>当前题库</b>重新出的问题。点上面的「按当前题库重新出题」生成。</div>';
    }
    // 现成英文素材区块（design/86 改动三）
    h += '<div class="mat-sec-title"><span class="mat-step-n">2</span>复用我背过的英文素材 <span class="tag">选填</span></div>';
    h += '<div class="mat-q"><div class="mat-q-hint">英文原文会原样保留。</div>';
    (store.answers.customEn || []).forEach(x => {
      h += '<textarea data-en="' + x.id + '" placeholder="粘贴一段英文原文…（原样保留，不会改写）">' + escapeHtml(x.text || '') + '</textarea>'
        + '<div class="mat-char" data-enchar="' + x.id + '"></div>'
        + '<div style="text-align:right;margin:2px 0 8px"><button class="mat-mini danger" data-del-en="' + x.id + '">删除本段</button></div>';
    });
    h += '<button class="mat-add" id="matAddEn">＋ 添加一段英文原文</button></div>';

    // 自由经历（extraMore 沿用）
    (store.answers.extraMore || []).forEach(x => { h += qCard(x.id, true); });
    h += '<div class="mat-actions"><button class="mat-add" id="matAdd">＋ 添加一段经历</button></div>';

    // 旧答案留底区（她 13:46：「之前填过的 8 张旧卡不能完全删掉，点一下能显示之前填过的一些内容」）
    //  → 提成**常驻可点入口**（原先只在有内容时渲染一个 <details>，换季后新卡一填就找不到旧内容了）
    const legacy = store.answers._legacy || {};
    const legacyKeys = Object.keys(legacy).filter(k => String(legacy[k] || '').trim());
    h += '<div class="mat-legacybar"><button type="button" class="mat-legacybar-btn" id="matLegacyToggle" aria-expanded="false" aria-controls="matLegacyBody">'
      + '我以前填过什么（' + legacyKeys.length + ' 条）<span class="mat-legacybar-caret">▸</span></button></div>';
    if(legacyKeys.length){
      h += '<div class="mat-legacy" id="matLegacyBody" hidden><div class="mat-legacy-tip">这些是你之前填过的内容，<b>仅供参考、不会自动套进新问题</b>。想到哪段可以用，就复制到下面的框里。</div>';
      legacyKeys.forEach(k => {
        h += '<div class="mat-legacy-item"><div class="mat-legacy-key">' + escapeHtml(k) + '</div>'
          + '<div class="mat-legacy-text">' + escapeHtml(String(legacy[k])) + '</div>'
          + '<button class="mat-mini" data-copy-legacy="' + escapeHtml(k) + '">复制</button></div>';
      });
      h += '</div>';
    }

    h += '<div class="mat-genbox"><div class="mat-sec-title"><span class="mat-step-n">3</span>生成</div>';
    h += '<div class="mat-actions"><button class="btn btn-primary btn-lg" id="matGen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px;vertical-align:-2px;margin-right:5px" aria-hidden="true"><path d="M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2c.8-.8.8-2 0-2.8s-2-.8-3 0z"/><path d="M9 11l4 4"/><path d="M13 7l4 4 3-3a2 2 0 0 0-3-3l-4 2z"/><path d="M14 4l6 6"/></svg>生成我的专属素材</button></div></div>';
    root.innerHTML = '<div class="mat-page">' + h + '</div>';

    /* ===== 10/4 15:30 她拍板新增：导入我已有的素材 → AI 整理成万能素材 =====
       场景（她原话）：「我自己可能也有一套已经准备好了的素材，就不需要这个平台给我生成素材了」。
       **独立入口，旁跳过人设与问卷** —— 不答题、不填人设，直接粘贴 → AI 整理。
       输入是中英混杂的零散文字（她积累的句子/段落/笔记/范文都行）；
       输出与「生成我的专属素材」完全同构（若干故事卡 + coverage + spineEn + goldenEn），
       复用同一套 SYS_MAT 规则与 normalizeMaterial / collectBatch / mergeBatch 链路，零新规则。 */
    h += '<div class="mat-import">'
      + '<button class="btn btn-ghost btn-block" type="button" id="matImportToggle" aria-expanded="false" aria-controls="matImportBody">'
        + '我已经有素材了，直接导入整理</button>'
      + '<div class="mat-import-body" id="matImportBody" hidden>'
        + '<div class="mat-q-hint">中文、英文或混合笔记都可以。'
          + '会整理成可以反复使用的故事卡。'
          + '不需要重新填写人设。</div>'
        + '<textarea id="matImportText" rows="9" placeholder="把你已有的素材粘在这里，一段一段分开写就行（空两行分段更清楚）…"></textarea>'
        + '<div class="mat-char" id="matImportChar"></div>'
        + '<div class="mat-actions"><button class="btn btn-primary" id="matImportGo" disabled>AI 整理成万能素材</button></div>'
        + '<div class="mat-import-tip">只整理你写过的内容，不补造经历。</div>'
      + '</div></div>';

    /* ===== 10-23 T-017a 两栏骨架（她拍板照设计稿做）=====
       左栏 268px：三步进度条 + 「为什么要先填人设」说明卡；
       右栏主区：人设卡 / 复用英文素材 / 已有素材导入 / 生成。
       ⚠️ 只加包裹层：所有 id / data-* / 事件绑定原样 —— 包在哪一层都不影响下面的 querySelector。 */
    root.innerHTML = '<div class="mat-page"><div class="mat-flow">'
      + '<aside class="mat-side">'
        + '<div class="mat-steps" id="matSteps">'
          + '<div class="mat-step on"><span class="mat-step-n2">1</span><div><b>人设卡</b><i>城市·身份·爱好</i></div></div>'
          + '<div class="mat-step"><span class="mat-step-n2">2</span><div><b>回答经历</b><i>用中文讲一遍</i></div></div>'
          + '<div class="mat-step"><span class="mat-step-n2">3</span><div><b>合成素材</b><i>串住整份题库</i></div></div>'
        + '</div>'
        + '<div class="mat-why-side"><b>为什么要先填人设</b>'
          + '<p>人设卡是<b>专门用来串题的</b>——它决定后面出的问题贴不贴你、生成的素材像不像你自己。'
          + '填的时候尽量写一份<b>万用人设</b>：城市 + 身份 + 性格 + 一个爱好，P1 / P2 / P3 都能往上套的那种。</p>'
          + '<p>接下来你只要<b>按顺序把十几张卡逐个讲一遍</b>，AI 会把答案合成几个故事——'
          + '这些故事考场上加一两句过渡就能接到很多道真题上，<b>不用准备十篇范文</b>。</p>'
        + '</div>'
      + '</aside>'
      + '<div class="mat-main">' + h + '</div>'
      + '</div></div>';
    // （原来的 root.innerHTML = h 已被上面这层两栏骨架取代，不要改回来）

    /* ---- 绑定 ---- */
    // 人设 A / 自由经历 extraMore（沿用原 textarea 链路）
    root.querySelectorAll('textarea[data-q]').forEach(ta => {
      ta.addEventListener('input', () => {
        const id = ta.dataset.q;
        if(id && id[0] === 'X'){ const ex = (store.answers.extraMore || []).find(e => e.id === id); if(ex) ex.text = ta.value; }
        else store.answers[id] = ta.value;
        saveStore();
        updateChar(ta);
      });
      updateChar(ta);
    });
    // 现成英文素材
    root.querySelectorAll('textarea[data-en]').forEach(ta => {
      const save = () => {
        const x = (store.answers.customEn || []).find(e => e.id === ta.dataset.en);
        if(x) x.text = ta.value;
        saveStore();
        const ch = document.querySelector('[data-enchar="' + ta.dataset.en + '"]');
        if(ch) ch.textContent = ta.value.trim().length ? ('已粘贴 ' + ta.value.trim().length + ' 字符（将原样保留）') : '';
      };
      ta.addEventListener('input', save);
      save();
    });
    root.querySelectorAll('[data-del-en]').forEach(b => {
      b.onclick = () => {
        store.answers.customEn = (store.answers.customEn || []).filter(e => e.id !== b.dataset.delEn);
        saveStore(); render();
      };
    });
    const addEn = $('#matAddEn');
    if(addEn) addEn.onclick = () => {
      (store.answers.customEn = store.answers.customEn || []).push({ id: 'CE' + Date.now().toString(36), text: '' });
      saveStore(); render();
    };
    const addMore = $('#matAdd');
    if(addMore) addMore.onclick = () => {
      (store.answers.extraMore = store.answers.extraMore || []).push({ id: 'X' + Date.now(), text: '' });
      saveStore(); renderQuestionnaire(root);
    };
    // 动态卡交互（点击类统一重渲；文本类仅保存不重渲）
    root.querySelectorAll('[data-yn-card]').forEach(b => {
      b.onclick = () => {
        setStepVal(b.dataset.ynCard, b.dataset.ynK, b.dataset.ynVal);
        render();
      };
    });
    root.querySelectorAll('[data-pick-card]').forEach(b => {
      b.onclick = () => {
        pickOption(b.dataset.pickCard, b.dataset.pickK, b.dataset.pickOpt, b.dataset.multi === '1');
        render();
      };
    });
    root.querySelectorAll('[data-skip-card]').forEach(b => {
      b.onclick = () => { setSkipped(b.dataset.skipCard, true); render(); };
    });
    root.querySelectorAll('[data-unskip-card]').forEach(b => {
      b.onclick = () => { setSkipped(b.dataset.unskipCard, false); render(); };
    });
    /* 10-23 T-017b：卡头点一下展开/收起。只切 DOM class 与 hidden，不重渲 ——
       重渲会把已经打进去但还没失焦的输入框内容闪没了。 */
    root.querySelectorAll('[data-cardopen]').forEach(head => {
      const toggle = () => {
        const cid = head.dataset.cardopen;
        const card = head.closest('.mat-plan-card');
        const body = card && card.querySelector('.mat-qbody');
        if (!body) return;
        const willOpen = body.hidden;
        body.hidden = !willOpen;
        card.classList.toggle('open', willOpen);
        head.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        _matOpen[cid] = willOpen;
      };
      head.addEventListener('click', toggle);
      head.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
      });
    });
    /* 「全部展开 / 全部收起」—— 一次性切全部，再按当前状态改按钮文案 */
    const _expBtn = $('#matQExpand');
    if (_expBtn) {
      _expBtn.onclick = () => {
        _matAllOpen = !_matAllOpen;
        root.querySelectorAll('.mat-plan-card').forEach(card => {
          const cid = card.dataset.cardid;
          const body = card.querySelector('.mat-qbody');
          const head = card.querySelector('[data-cardopen]');
          if (!body) return;
          body.hidden = !_matAllOpen;
          card.classList.toggle('open', _matAllOpen);
          if (head) head.setAttribute('aria-expanded', _matAllOpen ? 'true' : 'false');
          if (cid) _matOpen[cid] = _matAllOpen;
        });
        _expBtn.textContent = _matAllOpen ? '全部收起' : '全部展开';
      };
    }
    // 10/2 平台自带万用人设：点一下把该 preset 填进人设卡输入框（不自动 submit，让她看清再改）
    root.querySelectorAll('[data-preset]').forEach(b => {
      b.onclick = () => {
        const p = PERSONA_PRESETS[Number(b.dataset.preset)];
        if (!p) return;
        store.answers.A = p.text;
        saveStore();
        render();
        const ta = document.querySelector('[data-q="A"]');
        if (ta) { ta.focus(); if (ta.scrollIntoView) ta.scrollIntoView({ block:'center' }); }
        toast('已填入「' + p.name + '」人设，可以直接改成你自己的');
      };
    });
    root.querySelectorAll('[data-step-card]').forEach(ta => {
      ta.addEventListener('input', () => {
        const cid = ta.dataset.stepCard, k = ta.dataset.stepK;
        // mono 独白：自增高 + 字数提示
        if(ta.tagName === 'TEXTAREA'){
          ta.style.height = 'auto';
          ta.style.height = (ta.scrollHeight + 2) + 'px';
          if(k === 'mono'){
            const mc = document.querySelector('[data-monochar="' + cid + '"]');
            if(mc) mc.textContent = monoCounterTip(ta.value);
          }
        }
        // multi 卡「其他」自填：文本并入数组（已勾选项保留，严禁整键覆盖）；单选/text 直接存字符串
        let ps = null;
        const pc = (store.plan && Array.isArray(store.plan.cards)) ? store.plan.cards.find(c => c && c.id === cid) : null;
        if(pc && Array.isArray(pc.steps)) ps = pc.steps.find(st => st && st.k === k) || null;
        if(pc && pc.type === 'mono' && Array.isArray(pc.followups)) ps = pc.followups.find(st => st && st.k === k) || null;
        if(ps && ps.multi){
          const st = cardState(cid);
          const prev = Array.isArray(st.s[k]) ? st.s[k] : [];
          const opts = Array.isArray(ps.options) ? ps.options : [];
          const kept = prev.filter(x => opts.indexOf(x) >= 0);
          const txt = ta.value.trim();
          st.s[k] = txt ? kept.concat([txt]) : kept;
          saveStore();
        } else {
          setStepVal(cid, k, ta.value);
        }
      });
    });
    // mono 独白初始自增高（恢复已填内容时不被 rows=5 截断）
    root.querySelectorAll('textarea[data-step-card][data-step-k="mono"]').forEach(ta => {
      ta.style.height = 'auto';
      ta.style.height = (ta.scrollHeight + 2) + 'px';
    });
    const backLink = $('#matBackToResult');
    if(backLink) backLink.onclick = () => { mode = 'result'; render(); };
    /* 10/4 02:00 A 版：「为什么要先填人设？」折叠开关（原 8 行常驻 → 点开才展开） */
    const whyT = $('#matWhyToggle'), whyB = $('#matWhyBody');
    if(whyT && whyB){
      whyT.onclick = () => {
        const open = whyB.hidden;
        whyB.hidden = !open;
        whyT.setAttribute('aria-expanded', open ? 'true' : 'false');
        whyT.classList.toggle('on', open);
      };
    }
    // 规划 / 重新规划
    const pg = $('#matPlanGen');
    if(pg) pg.onclick = () => doPlan(!!(store.plan && Array.isArray(store.plan.cards) && store.plan.cards.length));
    const rp = $('#matReplanBtn');
    if(rp) rp.onclick = () => doPlan(true);
    /* 10/4 13:46 她拍板：旧卡内容不能删，要有入口能翻出来看（原先是 <details> 原生折叠，
       换季后新卡一填就找不到在哪 → 改成常驻按钮 + 显式 hidden 切换）。 */
    const lgT = $('#matLegacyToggle'), lgB = $('#matLegacyBody');
    if(lgT){
      lgT.onclick = () => {
        if(!lgB) return;
        const open = lgB.hidden;
        lgB.hidden = !open;
        lgT.setAttribute('aria-expanded', open ? 'true' : 'false');
        const car = lgT.querySelector('.mat-legacybar-caret');
        if(car) car.textContent = open ? '▾' : '▸';
      };
    }
    // 旧答案复制
    root.querySelectorAll('[data-copy-legacy]').forEach(b => {
      b.onclick = () => {
        const k = b.dataset.copyLegacy;
        const txt = String((store.answers._legacy || {})[k] || '');
        copyText(txt, () => { b.textContent = '已复制'; setTimeout(() => { b.textContent = '复制'; }, 1500); });
      };
    });
    $('#matGen').onclick = generate;
    bindImport(root);
  }

  /* ================================================================
     10/4 15:30 新功能：导入我已有的素材 → AI 整理成万能素材
     —— 场景：她自己有一套准备好的素材，不需要平台再生成一遍。
     —— 独立入口，**旁跳过人设与问卷**：不答题、不填人设，粘贴 → AI 整理。
     —— 输出与「生成我的专属素材」同构，直接进 store.materials，走既有素材卡渲染
        （可编辑 / 重生成 / 删除 / 详情看 coverage），零新渲染逻辑。
     设计要点：复用 SYS_MAT 全部规则（合并去重 / 覆盖宁多勿漏 / 纯英文原样保护 /
     结构化背诵卡通用识别 / 原句照背 / 不强制词数与故事个数）—— 导入素材与答题素材**本质是同一件事**，
     只是输入来源不同，所以不另立 prompt，只换一个 user 包装。 */
  let importBusy = false;
  function splitImportedText(txt){
    // 空两行分段；单段内也允许用「1. / 2. / · 」这类序号行再切一刀，兼容她整坨粘贴
    return String(txt || '').split(/\n\s*\n+/)
      .map(s => s.trim()).filter(Boolean)
      .map(seg => seg.length > 400
        ? seg.split(/\n(?=\s*(?:\d+[.、)]|[-·*])\s)/).map(x => x.trim()).filter(Boolean)
        : [seg])
      .reduce((a, b) => a.concat(b), []);
  }
  function bindImport(root){
    const tg = $('#matImportToggle'), body = $('#matImportBody');
    const ta = $('#matImportText'), go = $('#matImportGo'), cnt = $('#matImportChar');
    if(!tg || !body || !ta) return;
    // 面板状态存 store（换 tab / 重渲染后保持展开，不丢她已粘的内容）
    tg.onclick = () => {
      const open = body.hidden;
      body.hidden = !open;
      tg.setAttribute('aria-expanded', open ? 'true' : 'false');
      store.answers.importOpen = open;
      saveStore();
      if(open) setTimeout(() => ta.focus(), 60);
    };
    if(store.answers.importOpen){ body.hidden = false; tg.setAttribute('aria-expanded', 'true'); }
    // 文本持久化（只存文本，不进 DATA.materials.plan，跨设备同步照旧走 answers）
    const paint = () => {
      const n = String(ta.value || '').trim().length;
      if(cnt) cnt.textContent = n ? ('已粘 ' + n + ' 字 · 识别为 ' + splitImportedText(ta.value).length + ' 段') : '';
      if(go) go.disabled = n < 10;
    };
    ta.value = store.answers.importText || '';
    ta.addEventListener('input', () => { store.answers.importText = ta.value; saveStore(); paint(); });
    paint();
    if(go) go.onclick = () => doImport(ta.value);
  }

  async function doImport(txt){
    if(importBusy) return;
    const segs = splitImportedText(txt);
    if(!segs.length){ toast('先粘点素材进来'); return; }
    importBusy = true;
    if(window.AiTask) window.AiTask.start('material');
    const go = $('#matImportGo');
    const old = go ? go.textContent : '';
    if(go){ go.disabled = true; go.textContent = 'AI 正在整理…'; }
    try{
      // 每段包成 {title, raw} 交给同一条链路；title 用「导入第 N 段」，
      // 让 AI 在 logicZh / coverage 的说明里有可读的来源标识。
      const exps = segs.map((s, i) => ({ id: 'IM' + i, title: '导入第 ' + (i + 1) + ' 段', raw: s }));
      const res = await genMaterialsBatch(exps, ans('A'), true);   // 人设可选（她可能没填）；true = 导入整理模式
      const stories = (res.stories || []).map((s, i) => { const m = normalizeMaterial(s, i); delete m._goldenDropped; return m; })
                      .filter(m => m && String(m.storyEn || '').trim());
      if(!stories.length) throw new Error('AI 没有整理出可用的素材（导入的文字可能太短，试试多粘几段）');
      store.materials = stories;      // 直接替换 = 她的既有素材就是唯一真源，避免新旧混着看不清
      saveStore();
      mode = 'result';
      render();
      toast('已按你的素材整理出 ' + stories.length + ' 个故事，每段都算了能串哪些题');
    }catch(e){
      console.error('[materials] 导入整理失败', e);
      toast('整理失败：' + relayErrMsg(e));
      if(go){ go.disabled = false; go.textContent = old || 'AI 整理成万能素材'; }
    }finally{
      if(window.AiTask) window.AiTask.end();
      importBusy = false;
    }
  }

  /* 文本复制（clipboard API 优先，execCommand 兜底） */
  function copyText(txt, done){
    const fallback = () => {
      try{
        const ta = document.createElement('textarea');
        ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        if(done) done();
      }catch(e){ toast('复制失败，请手动长按选择复制'); }
    };
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(txt).then(() => { if(done) done(); }).catch(fallback);
    } else fallback();
  }

  /* 人设卡 A / 自由经历 extraMore 的 textarea 卡（QUESTIONS 静态表兜底沿用）
     10/2：placeholder 优先用 q.ph（人设卡专用引导句），没有才退回标题。 */
  function qCard(id, isExtraMore){
    const q = QUESTIONS.find(x => x.id === id);
    const title = q ? q.title : '补充经历';
    const hint = q ? q.hint : '补一段真实经历，兜底极端偏题（如交通工具/科学成就）。';
    const val = isExtraMore ? ((store.answers.extraMore || []).find(e => e.id === id) || {}).text || '' : store.answers[id] || '';
    const optCls = (q && q.group === 'extra') || isExtraMore ? ' optional' : '';
    const reqBadge = (q && q.required) ? '<span class="req">必填</span>' : (isExtraMore ? '' : '<span class="opt">选填</span>');
    return '<div class="mat-q' + optCls + '">'
      + '<div class="mat-q-head"><span class="mat-q-title">' + escapeHtml(title) + reqBadge + '</span></div>'
      + '<div class="mat-q-hint">' + escapeHtml(hint) + '</div>'
      + '<textarea data-q="' + id + '" placeholder="' + escapeHtml(q && q.ph ? q.ph : (q ? q.title : '真实经历…')) + '">' + escapeHtml(val) + '</textarea>'
      + '<div class="mat-char" data-char="' + id + '"></div>'
      + '</div>';
  }
  function updateChar(ta){
    const id = ta.dataset.q;
    const el = document.querySelector('[data-char="' + id + '"]'); if(!el) return;
    const n = ta.value.trim().length;
    let tip = '已写 ' + n + ' 字';
    let cls = '';
    if(n > 0 && n < 20){ tip += ' · 太短，AI 没细节可用'; cls = 'warn'; }
    else if(n >= 20 && n < 60){ tip += ' · 再补 1-2 个细节（看到什么 / 当时感受）'; cls = 'ok'; }
    else if(n >= 60){ tip += ' · 够了'; cls = 'good'; }
    el.textContent = tip;
    el.classList.remove('warn','ok','good');
    if(cls) el.classList.add(cls);
  }

  /* ---- 动态卡：取值/写值 ---- */
  function cardState(cid){
    store.answers.cards = store.answers.cards || {};
    if(!store.answers.cards[cid]) store.answers.cards[cid] = { s:{}, skipped:false };
    return store.answers.cards[cid];
  }
  function setStepVal(cid, k, v){ cardState(cid).s[k] = v; saveStore(); }
  function setSkipped(cid, sk){ cardState(cid).skipped = sk; saveStore(); }
  function pickOption(cid, k, opt, multi){
    const st = cardState(cid);
    if(multi){
      let arr = Array.isArray(st.s[k]) ? st.s[k].slice() : [];
      if(arr.indexOf(opt) >= 0) arr = arr.filter(x => x !== opt);
      else arr.push(opt);
      st.s[k] = arr;
    } else {
      st.s[k] = (st.s[k] === opt) ? null : opt;   // 单选再点一次取消
    }
    saveStore();
  }

  /* 动态卡渲染（4.4.4；design/89：mono 独白卡与旧 steps 卡双型分发，存量旧卡一行不动）
     10-23 T-017b：整卡改成「卡头常显 + 正文收起」，多张卡排两列网格（任务书 §T-017b）。
     ⚠️ 折叠状态只存内存（_matOpen），刷新后一律收起 —— 不写进 store，不动任何数据字段。 */
  let _matOpen = {};        // {cardId: true} 展开的卡
  let _matAllOpen = false;  // 「全部展开」按钮的全局态

  /* 一张卡的编号方块 + 标题行（两种卡型共用，避免两份卡头各写一遍） */
  function planCardHead(card, n, filled){
    const title = escapeHtml(ensureQuestionTitle(card.title || ''));
    const cov = Array.isArray(card.topics) ? card.topics.length : 0;
    const open = !!_matOpen[card.id];
    return '<div class="mat-q-head" data-cardopen="' + escapeHtml(card.id) + '" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '">'
      + '<span class="mat-qnum">' + n + '</span>'
      + '<span class="mat-qt">'
        + '<span class="mat-q-title">' + title + '</span>'
        + (cov ? '<span class="mat-qcov">覆盖：' + cov + ' 类</span>' : '')
      + '</span>'
      + '<span class="mat-qarrow" aria-hidden="true">▸</span>'
      + '</div>';
  }
  function planCard(card, n){
    if(card && card.type === 'mono') return planMonoCard(card, n);
    const st = cardState(card.id);
    if(st.skipped){
      return '<div class="mat-q mat-plan-skipped" data-unskip-card="' + escapeHtml(card.id) + '" title="点此恢复">'
        + '<span class="mat-skip-t">已跳过</span>'
        + '<span class="mat-skip-n">' + escapeHtml(ensureQuestionTitle(card.title || '')) + '</span>'
        + '<span class="mat-skip-a">点此恢复</span></div>';
    }
    const filled = hasCardAnswer(card, st);
    const open = !!_matOpen[card.id];
    let h = '<div class="mat-q mat-plan-card' + (open ? ' open' : '') + (filled ? ' filled' : '') + '" data-cardid="' + escapeHtml(card.id) + '">'
      + planCardHead(card, n || 0, filled);
    h += '<div class="mat-qbody"' + (open ? '' : ' hidden') + '>';
    if(card.reason) h += '<div class="mat-q-hint">' + escapeHtml(card.reason) + '</div>';
    // 10/2 她拍板删掉「这张卡覆盖 N 道当季题」折叠区：填卡阶段只管讲经历，覆盖题数是出素材后
    // 在口语页才用得上的信息，在这里show 出来只让人分心。card.topics 数据仍保留（formatCard
    // 生成素材时照样喂给 AI，coverage 矩阵照旧），此处纯 UI 层删除。
    // 门逻辑（她 9/23 反馈：答了「没有出去玩」还继续问「去了哪里」不通顺）：yesno 答「没有」→ 本卡后续步骤全部收起，
    // 改回「有」即恢复（setStepVal 会重渲）。答案侧无需清理——空值在 formatCard 里本来就不进素材。
    let gateClosed = false;
    (card.steps || []).forEach(step => {
      if(gateClosed) return;
      const v = st.s[step.k];
      h += planStep(card.id, step, v);   // 门步骤本身照常渲染（含 noHint），只收它后面的
      if(step.type === 'yesno' && v === '没有') gateClosed = true;
    });
    if(gateClosed){
      h += '<div class="mat-nohint">上一步选了「没有」，这张卡后面的问题先收起了——没有这段经历就不用编；点回「有」会恢复。</div>';
    }
    h += '<div class="mat-qfoot"><button class="mat-mini" data-skip-card="' + escapeHtml(card.id) + '">跳过此卡</button></div>';
    h += '</div></div>';
    return h;
  }
  /* design/89：mono 独白卡渲染——锚定真题展示 + 大独白框 + 折叠追问（followups 全选填）。
     独白走 data-step-card/data-step-k="mono" 复用既有存储链路（s.mono）；跳过/恢复逻辑照旧。 */
  function planMonoCard(card, n){
    const st = cardState(card.id);
    if(st.skipped){
      return '<div class="mat-q mat-plan-skipped" data-unskip-card="' + escapeHtml(card.id) + '" title="点此恢复">'
        + '<span class="mat-skip-t">已跳过</span>'
        + '<span class="mat-skip-n">' + escapeHtml(ensureQuestionTitle(card.title || '')) + '</span>'
        + '<span class="mat-skip-a">点此恢复</span></div>';
    }
    const filled = hasCardAnswer(card, st);
    const open = !!_matOpen[card.id];
    let h = '<div class="mat-q mat-plan-card mat-mono-card' + (open ? ' open' : '') + (filled ? ' filled' : '') + '" data-cardid="' + escapeHtml(card.id) + '">'
      + planCardHead(card, n || 0, filled);
    h += '<div class="mat-qbody"' + (open ? '' : ' hidden') + '>';
    if(card.reason) h += '<div class="mat-q-hint">' + escapeHtml(card.reason) + '</div>';
    // 10/2 她拍板删掉两处 UI：① 锚定真题块（把当季题目原文 + youShouldSay 要点整块写出来）
    // ② 「这张卡覆盖 N 道当季题」折叠区。她说「只要提出一个简单的问题，然后给一个对话框就行」。
    // anchor 数组本身一字未动 —— formatCard 生成素材时仍要靠它把真题喂给 AI，口语页覆盖矩阵照旧。
    // 大独白框（s.mono）
    // 🚨 10/4 13:43 她报「又让我填一个框填东西，我不知道这是何意味」→ placeholder 改成
    // 「像聊天一样，用中文讲一遍」的口吻，明确「用中文讲就行、当聊天说」。
    const monoVal = st.s.mono || '';
    h += '<textarea class="mat-mono-ta" data-step-card="' + escapeHtml(card.id) + '" data-step-k="mono" rows="5" placeholder="就像跟朋友聊天一样，用中文把上面这道题讲一遍：比如：什么时候、和谁、去了哪里、发生了什么……">' + escapeHtml(monoVal) + '</textarea>'
      + '<div class="mat-char" data-monochar="' + escapeHtml(card.id) + '">' + monoCounterTip(monoVal) + '</div>';
    // 折叠追问（followups 全部 optional，渲染复用 planStep；choice「其他」自填走既有链路）
    const fus = Array.isArray(card.followups) ? card.followups : [];
    if(fus.length){
      h += '<details class="mat-fu"><summary>AI 追问 · ' + fus.length + ' 问（选填，想不起来细节再展开）▸</summary>';
      fus.forEach(step => { h += planStep(card.id, step, st.s[step.k]); });
      h += '</details>';
    }
    h += '<div class="mat-qfoot"><button class="mat-mini" data-skip-card="' + escapeHtml(card.id) + '">跳过此卡</button></div>';
    h += '</div></div>';
    return h;
  }

  /* 这张卡填过没有（有任意一道题的答案 / 独白 / 追问非空即算填过）——
     只用来看卡头的视觉状态，不进任何数据。 */
  function hasCardAnswer(card, st){
    const s2 = (st && st.s) || {};
    return Object.keys(s2).some(k => {
      const v = s2[k];
      if(v == null) return false;
      if(Array.isArray(v)) return v.length > 0;
      return String(v).trim() !== '';
    });
  }
  function monoCounterTip(v){
    const n = String(v || '').trim().length;
    if(!n) return '有一个具体细节，就比完整但空泛的答案更有用';
    if(n < 40) return '已写 ' + n + ' 字 · 可以再补一个细节';
    if(n < 80) return '已写 ' + n + ' 字 · 可以了';
    return '已写 ' + n + ' 字';
  }
  function planStep(cid, step, val){
    const reqTag = step.optional ? '<span class="opt-tag">可留空</span>' : '';
    let h = '<div class="mat-step"><div class="mat-step-label">' + escapeHtml(step.label || '') + reqTag + '</div>';
    if(step.type === 'yesno'){
      h += '<div class="mat-yn">'
        + '<button type="button" class="' + (val === '有' ? 'on' : '') + '" data-yn-card="' + escapeHtml(cid) + '" data-yn-k="' + escapeHtml(step.k) + '" data-yn-val="有">有</button>'
        + '<button type="button" class="' + (val === '没有' ? 'on' : '') + '" data-yn-card="' + escapeHtml(cid) + '" data-yn-k="' + escapeHtml(step.k) + '" data-yn-val="没有">没有</button>'
        + '</div>';
      if(val === '没有' && step.noHint) h += '<div class="mat-nohint">' + escapeHtml(step.noHint) + '</div>';
    } else if(step.type === 'choice' && Array.isArray(step.options) && step.options.length){
      const arr = Array.isArray(val) ? val : [];
      h += '<div class="mat-chips">' + step.options.map(o => {
        const on = arr.indexOf(o) >= 0 || val === o;
        return '<button type="button" class="mat-chip pick' + (on ? ' on' : '') + '" data-pick-card="' + escapeHtml(cid) + '" data-pick-k="' + escapeHtml(step.k) + '" data-pick-opt="' + escapeHtml(o) + '"' + (step.multi ? ' data-multi="1"' : '') + '>' + escapeHtml(o) + '</button>';
      }).join('') + '</div>';
      // 「其他」选中 → 自填输入框（multi：文本并入数组；单选：文本即值）
      const otherPicked = arr.indexOf('其他') >= 0 || val === '其他';
      const otherText = (typeof val === 'string' && val && val !== '其他' && step.options.indexOf(val) < 0) ? val : (arr.filter(x => step.options.indexOf(x) < 0)[0] || '');
      if(otherPicked || otherText){
        h += '<input type="text" data-step-card="' + escapeHtml(cid) + '" data-step-k="' + escapeHtml(step.k) + '" value="' + escapeHtml(otherText || '') + '" placeholder="具体说说（其他）…">';
      }
    } else {
      // text（默认）：单行输入 + 示例 ph
      h += '<input type="text" data-step-card="' + escapeHtml(cid) + '" data-step-k="' + escapeHtml(step.k) + '" value="' + escapeHtml(val || '') + '"' + (step.ph ? ' placeholder="' + escapeHtml(step.ph) + '"' : '') + '>';
    }
    h += '</div>';
    return h;
  }
  /* 卡答案 → 纯文本（喂给 SYS_MAT）。格式：label 去问号：值；多选顿号拼接；空步跳过（design/86 §6.2）。
     design/89：mono 独白卡 raw = 【锚定真题】+ 独白全文 + 已答 followups。 */
  function labelNoQ(label){ return String(label || '').replace(/[？?]+\s*$/, ''); }
  function formatCard(card, st){
    const s = (st && st.s) || {};
    if(card && card.type === 'mono'){
      const mono = String(s.mono || '').trim();
      const fuParts = [];
      (card.followups || []).forEach(step => {
        if(!step || !step.k) return;
        const v = s[step.k];
        if(v == null) return;
        if(Array.isArray(v)){ if(v.length) fuParts.push(labelNoQ(step.label) + '：' + v.join('、')); return; }
        if(String(v).trim()) fuParts.push(labelNoQ(step.label) + '：' + String(v).trim());
      });
      if(!mono && !fuParts.length) return '';
      const anchors = Array.isArray(card.anchor) ? card.anchor : [];
      const zh = anchors.map(a => a && a.topic).filter(Boolean).join(' / ') || card.title || '';
      const en = anchors.map(a => a && a.promptEn).filter(Boolean)[0] || '';
      const lines = ['【锚定真题】' + zh + (en ? '（' + en + '）' : '')];
      if(mono) lines.push('我的回答：' + mono);
      if(fuParts.length) lines.push('追问补充：' + fuParts.join('；'));
      return lines.join('\n');
    }
    const parts = [];
    (card.steps || []).forEach(step => {
      const v = s[step.k];
      if(v == null) return;
      if(Array.isArray(v)){ if(v.length) parts.push(labelNoQ(step.label) + '：' + v.join('、')); return; }
      if(String(v).trim()) parts.push(labelNoQ(step.label) + '：' + String(v).trim());
    });
    return parts.join('；');
  }

  /* 把 store.plan 里那些卡的已填答案（独白 + 追问）全量搬进 answers._legacy。
     14:45 抽成独立函数：两处调用 —— ① 渲染时发现 plan 是旧 algo（先把答案保住再丢弃 plan）
     ② 重新出题成功后。**严禁静默丢弃用户已填内容**是本项目的硬约束。 */
  function harvestLegacyFromStalePlan(plan){
    const oldAnsAll = (store.answers && store.answers.cards) || {};
    if(!Object.keys(oldAnsAll).length) return;
    const cardsOf = (plan && Array.isArray(plan.cards)) ? plan.cards : [];
    store.answers._legacy = store.answers._legacy || {};
    Object.keys(oldAnsAll).forEach(cid => {
      const st = oldAnsAll[cid];
      if(!st) return;
      const oldCard = cardsOf.find(c => c && c.id === cid);
      const title = (oldCard && oldCard.title) || ('旧卡 ' + cid);
      const s = st.s || {};
      if(s.mono != null && String(s.mono).trim()){
        const key = '旧卡·' + title + '·独白';
        if(!store.answers._legacy[key]) store.answers._legacy[key] = String(s.mono).trim();
      }
      Object.keys(s).forEach(k => {
        if(k === 'mono') return;
        const v = s[k];
        if(v == null) return;
        const vs = Array.isArray(v) ? v.join('、') : String(v).trim();
        if(!vs) return;
        const step = ((oldCard && Array.isArray(oldCard.followups) ? oldCard.followups : [])
          .concat((oldCard && Array.isArray(oldCard.steps) ? oldCard.steps : []))).find(x => x && x.k === k);
        const key = '旧卡·' + title + '·' + labelNoQ((step && step.label) || k);
        if(!store.answers._legacy[key]) store.answers._legacy[key] = vs;
      });
    });
  }

  /* ---- design/86 改动一：动态问卷规划 genQuestionPlan ----
     AI 拿当季 P2 题库全量清单 → 聚类 → 10~14 张漏斗式问题卡。
     🚨 10/4 13:43 她报 P0：「出的题跟上个赛季我自己弄出来的素材库相关，完全跟题库无关」。
        根因 = 本函数原先在 isReplan 时把旧卡已填答案整段拼进 prompt 并要求 AI 沿用，
        AI 被旧素材牵着走。**现已整段删除旧答案 prefill —— 新卡一律从零出。**
        旧卡答案不丢：全部汇入 answers._legacy（见下方「旧卡答案全量留底」），页面上有常驻入口可查可复制。 */
  async function genQuestionPlan(isReplan){
    const bank = getBankP2List();
    const isFallback = !bank;
    const listStr = bank
      ? bank.map(b => b.title + (b.req ? '（要点：' + b.req + '）' : '')).join('\n')
      : CANON.join('、');
    let sys = SYS_PLAN;
    /* 10/4 13:43 P0 修法：旧答案不再进 prompt（isReplan 参数保留仅用于日志/未来，
       严禁再把 store.answers 的内容拼进 sys —— 那会让 AI 照着旧素材出题）。 */
    void isReplan;
    const user = '人设：' + (ans('A') || '（未提供）') + '\n\n【当季 P2 题库清单】\n' + listStr;
    const content = await callRelay('material_plan', [ { role:'system', content:sys }, { role:'user', content:user } ], 0.5, { max_tokens: 8192 });
    const j = aiJson(content);
    if(!j || !Array.isArray(j.cards) || !j.cards.length) throw new Error('问卷规划 JSON 解析失败');
    const bankTitles = bank ? bank.map(b => b.title) : null;
    const cards = cleanPlanCards(j.cards, bankTitles, isFallback, bank);
    if(!cards.length) throw new Error('AI 没有返回可用的问题卡');

    // 4.6 老数据兼容：静态 QUESTIONS 时代的字符串答案（B1~B5/C1~C4 等）整体移入 _legacy 留底（A 人设沿用）
    store.answers = store.answers || {};
    Object.keys(store.answers).forEach(k => {
      if(['A','extraMore','cards','customEn','_legacy'].indexOf(k) >= 0) return;
      if(typeof store.answers[k] === 'string'){
        store.answers._legacy = store.answers._legacy || {};
        if(store.answers._legacy[k] == null || store.answers._legacy[k] === '') store.answers._legacy[k] = store.answers[k];
        delete store.answers[k];
      }
    });

    /* 🚨 10/4 13:43：旧卡答案**全量**留底（原先只留「没被 prefill 采用的」，现在 prefill 已删，
       等于全部旧答案都是「没被采用」→ 直接整体搬进 _legacy，一条不丢）。
       新卡从零出，但玩家还能在页面上翻到之前填过什么。 */
    harvestLegacyFromStalePlan(store.plan);
    // 旧卡答案搬走后清空 cards（新卡从零填），但 _legacy 里已留底，不会丢
    store.answers.cards = {};

    // 新卡若有 prefill 字段（AI 仍可能返回）也照收，但正常路径下不会有
    cards.forEach(c => {
      const cur = store.answers.cards[c.id] || { s:{}, skipped:false };
      if(c.type === 'mono'){
        if(c.prefillMono != null && String(c.prefillMono).trim() && cur.s.mono == null) cur.s.mono = String(c.prefillMono).trim();
        (c.followups || []).forEach(st => {
          if(st && st.prefill != null && String(st.prefill).trim() && cur.s[st.k] == null) cur.s[st.k] = String(st.prefill).trim();
        });
      } else {
        (c.steps || []).forEach(st => {
          if(st && st.prefill != null && String(st.prefill).trim() && cur.s[st.k] == null) cur.s[st.k] = String(st.prefill).trim();
        });
      }
      store.answers.cards[c.id] = cur;
    });
    store.plan = { bankVersion: DATA.speakingVersion || 0, bankSeason: bankSeasonNow(), isFallback: !!isFallback, cards: cards, algo: PLAN_ALGO };
    saveStore();
  }
  /* AI 返回卡清洗（4.3.4，前端必须做，不信任 AI 自觉）。
     design/89：mono 独白卡（type:'mono'，anchor 锚定真题 + followups 折叠追问）与旧 steps 卡双型兼容；
     anchor 的 topic 走 matchBankTitle 纠偏后，promptEn/req 一律由题库真值回填（AI 侧字段仅兜底）。 */
  /* 🚨 10/4 13:43 P0 兜底：AI 输出的卡片标题必须是「能直接开口回答的疑问句」，
     不是「和同桌男友一起学语言的经历」这种主题标签（她原话：「问的根本就不是题目了，而是一句话陈述」）。
     本函数只做展示层兜底 —— 把陈述句改写成问句；本来是问句的原样返回。 */
  function ensureQuestionTitle(t){
    let s = String(t || '').trim();
    if(!s) return s;
    // 🚨 只剥**句尾**标点：句中的问号必须留着
    // （反例：「有没有一个关系特别好的同桌？后来怎么样了？」→ 中间那个 ? 不能被吃掉）
    const clean = s.replace(/[。！!?]+$/g, '').trim();
    // 已是问句：以问号收尾，或带「吗/呢/吧」等口语疑问语气
    const hasQMark = /[？?]/.test(clean);
    const hasQParticle = /(吗|呢|吧)[？?]?$/.test(clean);
    // 以疑问词开头但**没有问号**（如「为什么你觉得自己适合这个专业」）—— 这类必须补问号，
    // 否则学员看到还是不知道这是在问自己什么（10/4 单测实锤）。
    const startsInterrogative = /^(你|您|有没有|是不是|为什么|怎么|什么|哪|谁|多少|能不能|要不要|会不会|哪个|哪些|什么时候)/.test(clean);
    if(hasQMark || hasQParticle) return clean;
    if(startsInterrogative) return clean + '？';
    // 陈述句 → 按结尾特征改写
    if(/(的经历|的一段|的人|的事|那次|那次经历)$/.test(clean)){
      const stem = clean.replace(/(的经历|的一段|的人|的事)$/, '');
      // 「A 的经历」→「关于 A，你还记得什么？」类
      if(/(的人)$/.test(clean)){
        const who = clean.replace(/的一个?人$/, '').replace(/的人$/, '');
        return '你身边有没有这样一个人：' + who + '？他/她身上有什么让你印象深刻的？';
      }
      if(/(的经历|的一段)$/.test(clean)){
        return '能不能讲讲' + stem + '这段经历？当时具体发生了什么？';
      }
      return '关于' + stem + '，你能讲讲具体是怎么发生的吗？';
    }
    if(/^一次/.test(clean)){
      return '最近一次' + clean.replace(/^一次/, '') + '，是什么时候、和谁、发生了什么？';
    }
    // 兜底：句尾补一个中性追问
    return clean + '——具体是什么时候、和谁一起发生的？';
  }
  function cleanPlanCards(rawCards, bankTitles, isFallback, bankFull){
    const out = [];
    (Array.isArray(rawCards) ? rawCards : []).forEach((c, i) => {
      const isMono = !!(c && c.type === 'mono');
      if(!c || !c.title) return;
      if(!isMono && (!Array.isArray(c.steps) || !c.steps.length)) return;   // 旧 steps 卡仍要求 steps 非空
      const card = {
        id: String(c.id || ('q' + Date.now().toString(36) + i)),
        title: String(c.title),
        reason: String(c.reason || ''),
        topics: []
      };
      /* 🚨 10/4 13:43 她报「问的根本不是题目，是一句话陈述」—— AI 仍可能无视 prompt 输出主题标签。
         前端兜一层：把「…的经历 / …的人 / …的一段 / 一次…」这类陈述句改写成疑问句。
         改不动的（本来就是问句）原样保留。**纯展示层兜底，不影响 AI 侧真值。** */
      card.title = ensureQuestionTitle(card.title);
      if(isMono){
        card.type = 'mono';
        card.anchor = [];
        card.followups = [];
      } else {
        card.steps = [];
      }
      // topics 纠偏：落到当季题库真实题名（兜底模式跳过纠偏，原样保留 CANON 名）；去重
      const seenT = new Set();
      (Array.isArray(c.topics) ? c.topics : []).forEach(t => {
        let name = String(t || '').trim();
        if(!name) return;
        if(!isFallback && bankTitles){
          const bt = matchBankTitle(name, bankTitles);
          if(!bt) return;
          name = bt;
        }
        if(seenT.has(name)) return;
        seenT.add(name);
        card.topics.push(name);
      });
      if(isMono){
        // anchor：1~2 道真题，topic 纠偏；promptEn/req 从题库真值回填（AI 给的只做兜底）
        const seenA = new Set();
        (Array.isArray(c.anchor) ? c.anchor : []).slice(0, 2).forEach(a => {
          if(!a) return;
          let name = (typeof a === 'string') ? a.trim() : String(a.topic || '').trim();
          if(!name || seenA.has(name)) return;
          if(!isFallback && bankTitles){
            const bt = matchBankTitle(name, bankTitles);
            if(!bt) return;
            name = bt;
          }
          seenA.add(name);
          const hit = (Array.isArray(bankFull) ? bankFull : []).find(b => b.title === name);
          card.anchor.push({
            topic: name,
            promptEn: (hit && hit.promptEn) || String(a.promptEn || ''),
            req: (hit && hit.reqArr && hit.reqArr.length) ? hit.reqArr.slice() : (Array.isArray(a.req) ? a.req.map(x => String(x || '').trim()).filter(Boolean).slice(0, 3) : [])
          });
        });
        // anchor 全部没锚上且非兜底模式 → 弃卡（锚定是 mono 卡的立卡前提）
        if(!card.anchor.length && !isFallback) return;
        // followups：最多 3 个；禁 yesno；强制 optional；choice 降级；「其他」末项
        (Array.isArray(c.followups) ? c.followups : []).slice(0, 3).forEach(st => {
          if(!st || !st.k || !st.label) return;
          if(st.type === 'yesno') return;
          let type = ['choice','text'].indexOf(st.type) >= 0 ? st.type : 'text';
          const step = { k: String(st.k), type: type, label: String(st.label), optional: true };
          if(step.type === 'text' && st.ph) step.ph = String(st.ph);
          if(step.type === 'choice'){
            let opts = Array.isArray(st.options) ? st.options.map(x => String(x || '').trim()).filter(Boolean) : [];
            if(opts.length < 2){ step.type = 'text'; }   // choice 无 options/<2 → 降级 text
            else {
              if(opts[opts.length - 1] !== '其他') opts.push('其他');
              step.options = opts.slice(0, 7);
              if(st.multi) step.multi = true;
            }
          }
          card.followups.push(step);
        });
        if(c.prefillMono != null && String(c.prefillMono).trim()) card.prefillMono = String(c.prefillMono).trim();
        if(card.anchor.length || card.topics.length) out.push(card);
      } else {
        // steps：最多 6 个；type 白名单；choice 降级；「其他」末项；yesno 补 noHint
        (c.steps || []).slice(0, 6).forEach(st => {
          if(!st || !st.k || !st.label) return;
          let type = ['yesno','choice','text'].indexOf(st.type) >= 0 ? st.type : 'text';
          const step = { k: String(st.k), type: type, label: String(st.label) };
          if(step.type === 'text' && st.ph) step.ph = String(st.ph);
          if(st.optional) step.optional = true;
          if(step.type === 'choice'){
            let opts = Array.isArray(st.options) ? st.options.map(x => String(x || '').trim()).filter(Boolean) : [];
            if(opts.length < 2){ step.type = 'text'; }   // choice 无 options/<2 → 降级 text
            else {
              if(opts[opts.length - 1] !== '其他') opts.push('其他');
              step.options = opts.slice(0, 7);
              if(st.multi) step.multi = true;
            }
          }
          if(step.type === 'yesno' && !st.noHint) step.noHint = '再想想：上周末、春节、暑假、谁的生日这些时间点有没有过类似的事；实在没有就跳过此卡。';
          if(st.prefill != null && String(st.prefill).trim()) step.prefill = String(st.prefill).trim();
          card.steps.push(step);
        });
        if(card.steps.length) out.push(card);
      }
    });
    return out;
  }
  /* 规划入口（含 loading/失败兜底 4.7） */
  async function doPlan(isReplan){
    if(planLoading) return;
    planLoading = true;
    planDone = false;
    planError = '';
    if(window.AiTask) window.AiTask.start('material');
    try{ render(); }catch(_){}
    try{
      await genQuestionPlan(isReplan);
      freeMode = false;
      planDone = true;
      toast('已按当季题库出好 ' + (store.plan.cards.length) + ' 张问题卡，逐卡点选就行');
    }catch(e){
      console.error('[materials] 问卷规划失败', e);
      /* 额度 / 会员 / 登录原因不是「出题算法失败」，不能顺手切自由填写——
         否则用户刚被拦下，又被引导去生成，下一步只会再撞一次墙。 */
      if(e && (e.code === 'quota_limit' || e.code === 'vip_required' || e.code === 'AUTH_REQUIRED' || e.code === 'user_limit')){
        planError = relayErrMsg(e);
        toast(planError);
        return;
      }
      /* 🚨 14:45 她 14:45 截图里「点了重新出题还是旧卡」的**真凶就在这**：
         原来只判断 `store.plan` 有没有卡 → 旧算法 plan（stale）也算「有」→ 走 else 分支
         「旧问题保留，可重试」→ **旧卡原封不动留在页面上**，她看到的就是「prompt 没用」。
         修：stale plan 不算可用旧 plan（与渲染层 algoStale 同一把尺），
             失败时直接进自由填写模式，**绝不把旧卡留在「专属经历问题」位上冒充新题**。 */
      const planAlgoNow = store.plan ? (store.plan.algo || 1) : 0;
      const hasUsablePlan = !!(store.plan && Array.isArray(store.plan.cards) && store.plan.cards.length)
                            && planAlgoNow === PLAN_ALGO;
      if(!hasUsablePlan){
        planError = relayErrMsg(e) + '。已切换为自由填写模式，直接写经历也能生成';
        freeMode = true;
        // 旧答案先进留底，别丢
        try{ harvestLegacyFromStalePlan(store.plan); }catch(_){}
        store.answers.extraMore = store.answers.extraMore || [];
        while(store.answers.extraMore.length < 3) store.answers.extraMore.push({ id: 'X' + Date.now().toString(36) + Math.random().toString(36).slice(2,5), text: '' });
        saveStore();
        toast('按题库出题失败：' + e.message + '。已切换为自由填写模式，直接写经历也能生成');
      } else {
        planError = relayErrMsg(e) + '（旧问题保留，可重试）';
      }
      toast(planError);
    }finally{
      if(window.AiTask) window.AiTask.end();
      planLoading = false;
      try{ render(); }catch(_){}
      document.dispatchEvent(new CustomEvent('mat:plan-done', { detail: {
        ok: planDone, error: planError || '', freeMode: !!freeMode
      }}));
    }
  }

  /* ---------- 生成 ---------- */
  async function generate(){
    editing = -1;   // 重新生成整体替换素材集，重置编辑态，避免旧下标错位指向错误的卡（f 类：跨操作状态隔离）
    // 收集经历（design/86 §6：A 人设 + 动态卡 + 现成英文素材 + 自由经历）
    const experiences = [];
    const personaText = (store.answers.A || '').trim();
    let answeredCards = 0, hasCustom = false, hasExtra = false;
    const shortTitles = [];
    const plan = store.plan;
    const cardAns = store.answers.cards || {};
    if(plan && Array.isArray(plan.cards)){
      plan.cards.forEach(c => {
        const st = cardAns[c.id];
        if(!st || st.skipped) return;
        const raw = formatCard(c, st);
        if(!raw) return;
        answeredCards++;
        experiences.push({ id: c.id, title: c.title || '经历', raw: raw });
        if(raw.length < 40) shortTitles.push(c.title || c.id);   // 短卡进软门槛
      });
    }
    (store.answers.customEn || []).forEach((x, i) => {
      const t = String(x.text || '').trim();
      if(!t) return;
      hasCustom = true;
      // 中文字符占比 <5% 的段 tryBatch 自动打「原样保护」标（规则 5.2），无需额外标记
      experiences.push({ id: 'CE' + i, title: '现成英文素材（原样保留）', raw: t });
    });
    (store.answers.extraMore || []).forEach(x => {
      if((x.text || '').trim()){ hasExtra = true; experiences.push({ id: x.id, title: '补充经历', raw: x.text.trim() }); }
    });
    // 校验
    if(!personaText){ toast('先填上面第一张「人设卡」再生成'); return; }
    if(!answeredCards && !hasCustom && !hasExtra){ toast('至少回答一个问题、添加一段经历，或粘贴一段英文素材，再生成。'); return; }

    // P2：素材质检软门槛——拼接后 <40 字的非跳过动态卡先提示补充（不强制拦截，可点「直接生成」放行）
    if(shortTitles.length && !shortWarned){
      shortWarned = true;
      showShortWarning(shortTitles);
      return;
    }

    setLoading('正在把你的故事整合成万能素材…');
    if(window.AiTask) window.AiTask.start('material');
    try{
      // 1) 人设：失败沿用旧人设（没有旧的才用占位）；人设失败不拦截整批
      let persona = null;
      try{ persona = await genPersona(personaText); }
      catch(e){ persona = (store.persona && !store.persona._fallback) ? store.persona : fallbackPersona(personaText); }
      // 2) 整批生成（9/19 定版：失败绝不落库——旧「模板兜底」会把问卷原话当素材卡存进库，已废）
      const result = await genMaterialsBatch(experiences, personaText);
      if(!result.stories || !result.stories.length) throw new Error('AI 没有返回任何故事');

      // 重新生成 = 整库替换：旧素材一律不留（用户的问卷答案都在，重新生成即可复原等价故事）
      store.persona = persona; store.materials = result.stories;
      store.bankVersion = DATA.speakingVersion;   // P2：记录生成时题库版本
      store.bankSeason = bankSeasonNow();        // 10/6：季节也记一份，换季提示只看它（见 isSeasonStale）
      // 给每张素材卡补稳定 id（AI 未必返回），供删除墓碑与跨设备去重使用
      store.materials.forEach(m => { if(m && m.id == null) m.id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2,7); });
      // 英文故事混入中文词时自动重写为纯英文（自愈，仅在检测到中文时才多一次调用）
      setLoading('正在检查英文稿…');
      try{ await fixStoryEnglish(); }catch(_){ /* 自愈失败不阻断批次 */ }
      store.materialsEpoch = Date.now();   // 生成批次戳：云端合并时凭此整体替换旧素材，避免旧卡片被并集回残留
      saveStore();
      mode = 'result';
      render();
      const dropMsg = (result.goldenDropped > 0) ? '；另有 ' + result.goldenDropped + ' 句万能句因未内嵌故事正文被丢弃，建议重新生成' : '';
      toast('已生成 ' + result.stories.length + ' 张全新素材卡，去口语页开练即可' + dropMsg);
    }catch(e){
      console.error('[materials] 生成失败', e);
      toast('素材生成失败：' + relayErrMsg(e) + '（未保存任何内容，可重试）');
      render();
    }finally{
      if(window.AiTask) window.AiTask.end();
    }
  }

  function setLoading(msg){
    const root = rootEl(); if(!root) return;
    root.innerHTML = '<div class="mat-loading"><div class="mat-spinner"></div>' + escapeHtml(msg) + '</div>';
  }

  /* P2：质检软门槛提示——列出偏短的经历卡，给「直接生成」放行按钮 */
  function showShortWarning(titles){
    const root = rootEl(); if(!root) return;
    const old = document.querySelector('.mat-shortwarn'); if(old) old.remove();
    const div = document.createElement('div');
    div.className = 'mat-shortwarn';
    div.innerHTML = '<b>先补两个细节？</b>这几段经历偏短（不到 40 字），AI 只能干巴巴地拼，故事会不像真的：'
      + '<div class="mat-shortwarn-list">' + titles.map(n => '· ' + escapeHtml(n)).join('<br>') + '</div>'
      + '<div class="mat-shortwarn-actions"><button class="btn btn-primary" id="matShortGen">直接生成</button><span class="mat-shortwarn-tip">建议回上面补 1-2 个细节（看到什么 / 当时感受）再生成</span></div>';
    root.prepend(div);
    div.scrollIntoView({ behavior:'smooth', block:'center' });
    document.getElementById('matShortGen').onclick = () => { div.remove(); generate(); };
  }

  /* 单次尝试：调一次 material，只做 JSON 解析（normalize 留到合并后统一过一遍，保证 id 下标连续） */
  async function tryBatch(subset, personaText, batchLabel, isImport){
    const expText = subset.map(e => {
      const raw = String(e.raw || '');
      const zhCount = (raw.match(/[\u4e00-\u9fff]/g) || []).length;
      const isEn = raw.length > 0 && (zhCount / raw.length) < 0.05;
      return '【' + e.title + '】' + (isEn ? '[原样保护·禁止改写]\n' : '\n') + raw;
    }).join('\n\n');
    // 拆批时明确告知 AI「只整合本批」，否则它会按全量答题、两批内容打架
    const headNote = batchLabel ? '（这是考生全部经历的第 ' + batchLabel + ' 批，只整合本批经历，stories 与 coverage 照常输出）\n\n' : '';
    const listNote = batchLabel ? '本批经历：\n' : '全部经历（含追问补充）：\n';
    /* 10/4 15:30 导入路径：她是自己已有的素材，不是答题填出来的经历。
       换一句口径 + 三条纪律：① 素材里的人称一律当考生本人（她粘的可能是范文/别人的句子）
       ② **严禁编造素材里没有的事实** —— 只能重组 / 合并 / 补过渡 ③ 纯英文按 5.2 原样保留 */
    const importNote = isImport
      ? '【本次是「导入整理」模式】下面是考生自己早就准备好的素材（可能是生活经历，也可能是结构化背诵卡：固定句式 / 万能素材 / { } 换词 / 中文逻辑链 / 铁律 / P1·P2 骨架，或零散笔记，中英混杂都行）。'
        + '你的任务是按系统提示的通用口径，把能反复用的素材尽量合并成最少的可复用卡、串住尽量多的题；不强制词数、不强制故事个数、不设字数硬顶。纪律：\n'
        + '1. **严禁编造素材里没有的事实、人物、地点、事件**。素材没写的绝对不能出现。\n'
        + '2. 生活经历：允许合并零散描述、补过渡句、把中文写成通顺英文、合并重复表述；结构化背诵卡：**英文原句（含 { } 占位）一律照背、一字不改、不重组语序、不翻译、只替换 { } 里的词**，中文逻辑链 / 铁律放进 logicZh / note。\n'
        + '3. 生活经历里的人称（I / he / she / you）一律视为**考生本人**，第三人称叙述某人改成第一人称；结构化背诵卡里的第三人称原句照背、不改人称。\n'
        + '4. 段标签（如「导入第 N 段」）只是来源标记，不是分卡依据：能合并的都并进同一批卡，别按段拆成很多张。\n'
      : '';
    const user = '人设：' + (personaText || '（未提供）') + '\n\n' + importNote + headNote + listNote + expText + '\n\n请把素材按「能重复利用就合并、尽可能少的可复用卡串住尽可能多的题」整合（生活经历合并成可背故事；结构化背诵卡按系统口径照背原句、不改写），coverage 尽量放开挂题，输出 stories JSON。';
    const content = await callRelay('material', [ { role:'system', content:buildSysMat() }, { role:'user', content:user } ], 0.7, { max_tokens: 8192 });
    const j = aiJson(content);
    if(!j || !Array.isArray(j.stories)) throw new Error('素材 JSON 解析失败');
    return j;
  }
  /* design/86 §7.2：拆批只合并 stories 与 coverageRate（uncovered/followups 链路已删） */
  function collectBatch(j){
    return {
      stories: Array.isArray(j.stories) ? j.stories : [],
      coverageRate: (typeof j.coverageRate === 'number' ? j.coverageRate : null)
    };
  }
  function mergeBatch(a, b){
    let rate = a.coverageRate;
    if(b.coverageRate != null) rate = (rate == null) ? b.coverageRate : Math.max(rate, b.coverageRate);
    return { stories: a.stories.concat(b.stories), coverageRate: rate };
  }
  /* 失败原因 → 她看得懂的一句话。
     🔴 AI-MAT-RELAY-ERR-1（10-29 A2）：她 18:3x 那次的真凶在这里 —— 她粘了 7957 字 / 42 段，
     服务端没接住（504/429 一类），但页面先把原因改写成了「格式错误，请少填几条经历」，
     还连弹了 4 条 toast。真实原因被吞掉，她会以为是自己素材写坏了去删。
     🔴 AI-ERR-RELAY-1（11-01 A1）：**这张表已经搬到共享层 js/common-ai.js 的 aiErrMsg()**，
        全站（单词 / 语料 / 写作 / 素材）统一用那一份，别在这儿养第二份 —— 两处各改一半
        就是这次重做的起因（旧表只认 6 个 code，daily_limit / ip_limit /
        relay_not_configured / upstream_429 / upstream_timeout 全漏到原始报错串上）。
        本函数保留成薄壳，只为补一句**素材页独有**的出路：会员闸时告诉她左下角
        「直接加上去」不花额度也能把文字存下来。 */
  function relayErrMsg(e){
    const base = (typeof aiErrMsg === 'function') ? aiErrMsg(e) : 'AI 这次没返回成功，过一分钟可重试';
    if(e && e.code === 'vip_required') return base + '；不想开会员也可以点左边「直接加上去」，把文字原样存成素材';
    return base;
  }

  /* 截断自愈（9/21）：输出被 max_tokens 截断时 JSON 解析必然失败。此时按经历条数二分拆批重试，
     最多两级拆分——正常路径请求次数与改前一致（1 次），拆批只是异常兜底。

     🔴 AI-MAT-RELAY-ERR-1（10-29 A2，她 18:3x 报「添加素材 → AI 智能生成 → AI 暂时不可用」）：
     上面这套拆批原来**不区分错误类型**——catch 里一律 `throw new Error(FAIL_MSG)`，于是
     ① 服务端 504/502/429 中断、403 会员闸、25 秒超时，全被改写成「格式错误，请少填几条经历」，
        让她以为是自己那 7957 个字写坏了，去删自己刚写好的素材（真凶根本不在她那儿）；
     ② 拆批只对「输出被截断」有意义，对服务端故障拆了还是一样失败，白白多打 2 次请求
        （实测 42 段走到底 = 3 次请求 / 4933ms），429 限流时还会**越限越打**；
     ③ callRelay 每次失败自己会弹一条「AI 服务暂时不可用」，拆 3 次就弹 3 条，
        连上最后那条假诊断一共 4 条 toast 糊她一脸。
     修法：只有「JSON 解析失败」（=输出被 max_tokens 截断，唯一值得拆的情况）才拆批重试；
     带 code 的中继/网络/额度错误原样上抛，由调用方按真实原因提示（见 relayErrMsg）。
     ⚠️ 判据用 `!e.code`：tryBatch 里截断抛的是裸 `new Error('素材 JSON 解析失败')`（无 code），
        而 callRelay 抛错一律带 code（AI_TIMEOUT / upstream_timeout / rate_limit / vip_required…）。 */
  async function genMaterialsBatch(exps, personaText, isImport){
    const FAIL_MSG = '素材生成失败（返回内容被截断或格式错误），请少填几条经历后重试';
    async function attempt(subset, depth, label){
      try{
        return collectBatch(await tryBatch(subset, personaText, label, isImport));
      }catch(e){
        // 非「输出截断」类错误：服务端故障 / 网络中断 / 额度与会员闸 —— 拆批救不回来，原样上抛
        if(e && e.code) throw e;
        // 全量失败要 >3 条才值得拆（≤3 条拆开也没多少 token 可省）；再往下最多拆到第二级
        const canSplit = subset.length > 1 && depth < 2 && (depth === 0 ? subset.length > 3 : true);
        if(!canSplit) throw new Error(FAIL_MSG);
        const half = Math.ceil(subset.length / 2);
        const ra = await attempt(subset.slice(0, half), depth + 1, '1/2');
        const rb = await attempt(subset.slice(half), depth + 1, '2/2');
        return mergeBatch(ra, rb);
      }
    }
    const res = await attempt(exps, 0, null, !!isImport);
    let dropped = 0;
    const stories = res.stories.map((s, i) => {
      const m = normalizeMaterial(s, i);
      dropped += (m._goldenDropped || 0);
      delete m._goldenDropped;      // 临时字段绝不落库
      return m;
    });
    return { stories: stories, coverageRate: res.coverageRate, goldenDropped: dropped };
  }
  async function genPersona(text){
    const content = await callRelay('material_persona', [ { role:'system', content:SYS_PERSONA }, { role:'user', content:'自我介绍：' + text } ], 0.4);
    const j = aiJson(content);
    if(!j || !j.persona) throw new Error('人设 JSON 解析失败');
    return j.persona;
  }

  function normalizeMaterial(s, i){
    const cov = Array.isArray(s.coverage) ? s.coverage : [];
    // 题名纠偏（与深挖同标准）：AI 返回的 topic 落回题库真实题名，落不上的丢弃 + 去重
    const bankTitles = (getBankP2List() || []).map(b => b.title);
    const seen = new Set();
    const covFixed = [];
    cov.forEach(c => {
      if(!c || !c.topic) return;
      const bt = matchBankTitle(String(c.topic), bankTitles);
      if(!bt || seen.has(bt)) return;
      seen.add(bt);
      covFixed.push({ topic: bt, fit: (String(c.fit) === 'natural' ? 'natural' : 'loose'), bridgeEn: String(c.bridgeEn || ''), note: String(c.note || '') });
    });
    const goldenRaw = Array.isArray(s.goldenEn) ? s.goldenEn.map(x => String(x || '').trim()).filter(Boolean) : [];
    const storyLower = String(s.storyEn || '').toLowerCase().replace(/[^a-z0-9 ]/g, '');
    // design/68 新口径：万能句必须是 storyEn 正文的子句（能在正文原样匹配到），孤儿万能句丢弃
    const goldenHit = goldenRaw.filter(g => {
      const key = g.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
      return key.length >= 8 && storyLower.includes(key.slice(0, 40));
    });
    const golden = goldenHit.slice(0, 3);
    // 孤儿万能句不再静默丢弃：计数回传，由 generate() 在成功 toast 里提示（临时字段，落库前剥掉）
    const goldenDropped = goldenRaw.length - goldenHit.length;
    return {
      _goldenDropped: goldenDropped,
      id: s.id || ('m' + Date.now() + '_' + i),
      title: s.title || ('故事' + (i + 1)),
      storyEn: s.storyEn || '',
      // design/86 骨架层：AI 摘句校验（≥4 句取前 7），不足走兜底抽取，保证每卡非空
      spineEn: computeSpine(s.storyEn, s.spineEn),
      goldenEn: golden,
      logicZh: s.logicZh || '',
      coverage: covFixed,
      confidence: s.confidence || 'high',
      pinned: false
    };
  }
  /* design/86 5.2/5.4：骨架句计算——AI 摘句必须是 storyEn 原句（规范化后整句包含），
     按正文出现顺序去重排序；命中 ≥4 取前 7；<4 自动兜底抽取（首句 + 含从句/转折连接词的句子
     最多 4 句 + 末句，仍不足按正文顺序补足 4~7 句）。编辑保存后传 aiSpine=null 全量重抽。 */
  function computeSpine(story, aiSpine){
    const s = String(story || '');
    if(!s.trim()) return [];
    const storyNorm = s.toLowerCase().replace(/[^a-z0-9 ]/g, '');
    const seen = new Set();
    const hit = [];
    (Array.isArray(aiSpine) ? aiSpine : []).forEach(x => {
      const g = String(x || '').trim();
      if(!g) return;
      const key = g.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
      if(key.length < 8 || seen.has(key) || !storyNorm.includes(key)) return;
      seen.add(key);
      hit.push({ g: g, pos: storyNorm.indexOf(key) });
    });
    hit.sort((a, b) => a.pos - b.pos);
    if(hit.length >= 4) return hit.map(x => x.g).slice(0, 7);
    const norm1 = t => String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
    const sents = (s.match(/[^.!?]+[.!?]+["'\u201d\u2019)]*\s*|[^.!?]+$/g) || []).map(x => x.trim()).filter(Boolean);
    if(!sents.length) return hit.map(x => x.g);
    const out = hit.map(x => x.g);
    const push = x => { if(x && !out.some(y => norm1(y) === norm1(x))) out.push(x); };
    push(sents[0]);
    const kw = /\b(because|when|who|which|that|but|although|however)\b/i;
    for(const sn of sents){ if(out.length >= 5) break; if(kw.test(sn)) push(sn); }
    push(sents[sents.length - 1]);
    for(const sn of sents){ if(out.length >= 4) break; push(sn); }
    return out.slice(0, 7);
  }
  function fallbackPersona(text){
    return { city:'', identity:text || '', values:[], traits:[], _fallback:true };
  }

  /* === 覆盖深挖：每张素材卡对当季题库全量重评（默认能串、宁多勿漏、题名纠偏落库） ===
     结果页换季横幅的「一键重新映射题族」入口；silent=true 为程序内部调用。 */
  async function deepDigCoverage(silent){
    if(window.AiTask) window.AiTask.start('remap');
    try{
      const bank = getBankP2List();
      const mats = (store.materials || []).filter(m => m && (m.coverage || []).length);
      if(!bank || !mats.length){
        // 9/23 她反馈：没有带 coverage 的卡时这里直接 return，版本号永远不对齐 → 换季横幅永远不消失。
        // 没有映射可过时，横幅已无意义：直接对齐版本号让横幅消失（bank 取不到时除外——那是数据异常，保留横幅）。
        if(bank && !mats.length && store.bankVersion !== DATA.speakingVersion){ store.bankVersion = DATA.speakingVersion; store.bankSeason = bankSeasonNow(); saveStore(); }
        return { applied: 0, failed: [] };
      }
      const newList = bank.map(b => b.title + (b.req ? '（要点：' + b.req + '）' : '')).join('\n');
      const bankTitles = bank.map(b => b.title);
      // 逐卡调用（单卡输出远小于全量，避免长输出被截断导致整体失败），
      // 每张卡对新题库【全量重评】，AI 返回的题名纠偏落回真实题库题名后再入库
      const rawAns = QUESTIONS.map(q => ans(q.id)).filter(v => v).map(v => '· ' + v.slice(0, 150)).join('\n');
      const sys = '你是雅思口语串题覆盖挖掘助手。考生正在对自己的素材卡做覆盖深挖。下面给出这张素材卡的故事内容（概要+中文逻辑）和考生问卷原始经历。你的任务是**把这张卡放到题库清单里全量重评一遍**。先理解考生的真实用法：考场上 90% 就是把故事原样讲出来，只临场加 1~2 句过渡点题——所以你的默认态度是「**能串**」，发挥想象力找联系，不要挑剔：\n'
        + '1. 判断标准不是「故事里有没有讲到这个」，而是「**站在考场上把故事讲出来，能不能自然引到这道题**」：直接讲就是 natural；稍微搭边、或临场加一句合理的话就能圆上，就是 loose；**拿不准的，也按 loose 列上**——考场上不合适临场放弃没有任何损失，漏列了考生才吃亏。允许即兴补充合理细节，这正是串题的实战用法。\n'
        + '2. 放开想：故事是个素材库，里面的人、地点、物品、瞬间、感受都能辐射成题。旅行/学校/家庭/常去的地方这类日常故事是万能辐射源——场景里合理出现的一切都能挂（建筑、比赛、食物、遇到的人、拥挤、嘈杂安静、天气、照片……）。例：去厦门的故事 → 高建筑（住的酒店楼层很高）、体育赛事（沙滩上正好有排球）、特别场合的食物（海鲜大餐）、拥挤的地方（轮渡人山人海）。\n'
        + '3. **抽象/观点类题更要放开想象**：想颁布的法律、规则、想做的改变、想解决的问题、传统、挑战、认为重要的事——这些题考的是「想法」，而任何经历都能自然生出一个想法（看到某件事 → 有个感受 → I want to… / I think…）。比如旅行路上见到有人破坏环境 → 顺理成章想颁布环保法律。把清单里的抽象题逐个想一遍：「这段经历能不能让人生出这个想法？」只要不是完全牵强，就按 loose 列上，note 写清那句过渡怎么讲。\n'
        + '4. 每张卡通常能列 10~20 题，宁多勿漏；topic **逐字复制题库清单里的题名**（「（要点：…）」前面的部分才是题名，不要改写、简写或合并近似题名——题库里「想颁布的新法律」「想要颁布的环保法律」「保护环境的法律」是三道不同的题，能挂就分别列出）；每条给 fit（natural|loose）、一句考场可直接念的英文点题句 bridgeEn（初中词汇、单一主谓简单句、15 词以内——这句就是考生临场要加的那句话）和中文 note（loose 写清那句过渡怎么讲，可写"即兴补：…"）。\n'
        + '输出严格 JSON：{"coverage":[{"topic":"","fit":"","bridgeEn":"","note":""}]}，不要任何解释文字。';
      let applied = 0; const failed = [];
      for(let i = 0; i < mats.length; i++){
        const m = mats[i];
        if(silent) setLoading('正在深挖覆盖 ' + (i + 1) + '/' + mats.length + '（提交后自动做，无需手动）…');
        const user = '素材卡：【' + (m.title || '未命名') + '】\n故事：' + String(m.storyEn || '').slice(0, 400) + '\n中文逻辑：' + (m.logicZh || '')
          + (rawAns ? '\n\n考生问卷原始经历（可从中取细节做即兴补充）：\n' + rawAns : '')
          + '\n\n题库清单：\n' + newList;
        let content;
        try{
          content = await callRelay('material_remap', [ { role:'system', content:sys }, { role:'user', content:user } ], 0.4, { max_tokens: 8192 });
        }catch(err){ failed.push((m.title || '未命名') + '：' + err.message); continue; }
        const j = aiJson(content);
        const covArr = (j && Array.isArray(j.coverage)) ? j.coverage : (j && Array.isArray(j.mappings) && j.mappings[0] && Array.isArray(j.mappings[0].coverage) ? j.mappings[0].coverage : null);
        if(!covArr){ failed.push((m.title || '未命名') + '：AI 返回格式异常'); continue; }
        // 题名纠偏 + 去重：AI 返回的题名先落到题库真实题名，落不上的丢弃（防止近似变体永不匹配矩阵）
        const seen = new Set();
        m.coverage = [];
        covArr.forEach(c => {
          if(!c || !c.topic) return;
          const bt = matchBankTitle(String(c.topic), bankTitles);
          if(!bt || seen.has(bt)) return;
          seen.add(bt);
          m.coverage.push({ topic: bt, fit: (String(c.fit) === 'natural' ? 'natural' : 'loose'), bridgeEn: String(c.bridgeEn || ''), note: String(c.note || '') });
        });
        applied++;
        saveStore();
        // 9/23 她反馈：逐卡 render 会把「⏳ 重新映射中…」按钮文字打回原样，看起来像点了没反应。
        // 改为只更新按钮进度文字，不整页重渲；全部完成后（handler 里）再 render 一次。
        if(!silent) remapProgress(applied, mats.length);
      }
      // 9/23 诚实口径：只要有失败卡就不对齐版本号（换季横幅保留，映射确实没完成，可再点重试）；
      // 旧代码全失败也盖版本号 → 横幅消失但映射还是旧的（假成功，违反「AI 失败绝不落库」）。
      if(!failed.length){ store.bankVersion = DATA.speakingVersion; store.bankSeason = bankSeasonNow(); }
      saveStore();
      if(DATA.settings.autoSync && DATA.settings.syncCode && typeof cloudUpload === 'function') cloudUpload(true);
      if(!silent){
        render();
        if(applied && !failed.length) toast('深挖完成：' + applied + ' 张素材卡已对齐当季题库');
        else if(applied) toast('深挖完成 ' + applied + ' 张；' + failed.length + ' 张失败（' + failed[0] + (failed.length > 1 ? ' 等' : '') + '）');
        else toast('深挖失败：' + failed.join('；'));
      }
      return { applied: applied, failed: failed };
    }catch(e){
      if(!silent){ render(); toast('深挖失败：' + e.message); }
      return { applied: 0, failed: [e && e.message] };
    }finally{
      if(window.AiTask) window.AiTask.end();
    }
  }

  /* 题名纠偏：AI 返回的 topic 落到题库真实题名。
     逐字相等优先；其次去空格/标点后的包含匹配（长度差 ≤3）；最后编辑距离 ≤1 兜底
     （AI 常在近似题名里插/漏一个字，如把「想要颁布的环保法律」写成「想颁布的环保法律」）。
     落不上返回 null（丢弃）。 */  function matchBankTitle(raw, titles){
    const norm = s => String(s || '').replace(/[\s《》「」『』·，,、()（）]/g, '');
    const n = norm(raw);
    if(!n) return null;
    const nT = titles.map(t => ({ t: t, n: norm(t) }));
    const exact = nT.find(x => x.n === n);
    if(exact) return exact.t;
    const cands = nT.filter(x => x.n !== n && (
      (x.n.indexOf(n) !== -1 && x.n.length - n.length <= 3) ||
      (n.indexOf(x.n) !== -1 && n.length - x.n.length <= 3) ||
      (Math.abs(x.n.length - n.length) <= 2 && lev1(x.n, n))
    ));
    if(cands.length){ cands.sort((a, b) => a.n.length - b.n.length); return cands[0].t; }
    return null;
  }
  /* 编辑距离 ≤1（短题名够用）：长度差≤1 时允许一次插入/删除/替换 */
  function lev1(a, b){
    if(Math.abs(a.length - b.length) > 1) return false;
    if(a.length === b.length){
      let diff = 0;
      for(let i = 0; i < a.length; i++){ if(a[i] !== b[i] && ++diff > 1) return false; }
      return true;
    }
    const L = a.length > b.length ? a : b, S = a.length > b.length ? b : a;
    let i = 0, j = 0, skipped = false;
    while(i < L.length && j < S.length){
      if(L[i] === S[j]){ i++; j++; continue; }
      if(skipped) return false;
      skipped = true; i++;
    }
    return true;
  }

  /* storyEn 中文污染自愈：问卷答案里的中文词（如「考研」）被 AI 原样搬进英文故事时，
     自动让 AI 重写为纯英文（生成流程内自动执行，无按钮无弹窗）。 */
  async function fixStoryEnglish(){
    const stripBraced = s => String(s || '').replace(/\{[^{}]*\}/g, '');
    const bad = (store.materials || []).filter(m => m && /[\u4e00-\u9fff]/.test(stripBraced(m.storyEn)));
    if(!bad.length) return;
    for(const m of bad){
      try{
        const content = await callRelay('material_fixen', [
          { role: 'system', content: '你是英语润色助手。给定段落是雅思口语背诵稿，其中夹杂了个别中文词。把所有中文词替换成简单英文表达（只用初中词汇，如 考研→the postgraduate exam，高考→the college entrance exam，雅思→IELTS，恋综→a dating reality show），其余内容一字不改，保持段落原样；花括号 { } 及其内部文字是用户要照背的换词占位，必须原样保留、不得翻译或删除。只输出修改后的纯英文段落，不要任何解释。' },
          { role: 'user', content: m.storyEn }
        ], 0.2);
        const fixed = String(content || '').trim().replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/, '');
        if(fixed && !/[\u4e00-\u9fff]/.test(stripBraced(fixed))) m.storyEn = fixed;
      }catch(_){}
    }
    saveStore();
  }

  /* 中文逻辑链切行：AI 给的是一条长串（· / ；/ 换行分隔），切成编号列表。
     切不出 2 行以上就原样返回一整条 —— 不硬切，免得把一句话拆断。 */
  function logicList68(txt){
    const raw = String(txt || '').trim();
    if(!raw) return '';
    let parts = raw.split(/\n+/).map(x => x.trim()).filter(Boolean);
    if(parts.length < 2){
      parts = raw.split(/\s*[·•]\s*|\s*；\s*|\s*;\s*/).map(x => x.trim()).filter(Boolean);
    }
    if(parts.length < 2) parts = [raw];
    return parts.map(x => '<li>' + escapeHtml(x) + '</li>').join('');
  }

  /* ---------- 结果页 ---------- */
  /* MAT-BULK-EDIT-1：批量删除要按 id 记选中，老数据可能没 id（历史上只在「生成」时补过一次，
     直接加进去的卡不一定有）→ 进批量前补齐。id 撞车时补后缀，不覆盖已有 id。 */
  function ensureMatIds(){
    const used = new Set((store.materials || []).map(m => m && m.id).filter(Boolean));
    let changed = false;
    (store.materials || []).forEach(m => {
      if(!m || m.id != null) return;
      let id;
      do { id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); } while(used.has(id));
      used.add(id); m.id = id; changed = true;
    });
    if(changed) saveStore();
  }
  function bulkSelArr(){
    const all = (store.materials || []).map(m => m && m.id);
    return [...bulkSel].filter(id => all.includes(id));
  }
  function bulkReset(){ bulkMode = false; bulkSel.clear(); bulkArmed = false; }
  /* 换季重映射运行态（模块级）：映射期间整页可能因软导航/切 tab 重渲，
     把进度挂变量而不是按钮文字上，render 时按变量还原「⏳ 重新映射中…」。 */
  var remapBusy = false, remapDone = 0, remapTotal = 0;
  function remapProgress(done, total){
    remapDone = done; remapTotal = total;
    const btn = document.getElementById('matRemapBtn');
    if(btn){ btn.disabled = true; btn.textContent = '⏳ 重新映射中… ' + done + '/' + total; }
  }
  function renderResults(root){
    let h = '';
    // 换季横幅：素材是在旧题库版本下生成的，题族映射可能已过时 → 一键重映射（复用 .mat-shortwarn 现有样式）
    if((store.materials || []).length && isSeasonStale(store)){
      const busyBtn = remapBusy
        ? '<button class="btn btn-primary" id="matRemapBtn" disabled>⏳ 重新映射中… ' + remapDone + '/' + remapTotal + '</button>'
        : '<button class="btn btn-primary" id="matRemapBtn">一键重新映射题族</button>';
      h += '<div class="mat-shortwarn" id="matBankWarn"><b>口语题库已换季</b>：这些素材是在旧版题库下生成的，每张卡「能串哪些题」的对照可能过时。'
        + '点下面的按钮，AI 会按当季题库把各卡重新串一遍（每张卡几秒、共约 1 分钟，完成后横幅自动消失；需要已配置 AI Key）。'
        + '<div class="mat-shortwarn-actions">' + busyBtn + '</div></div>';
    }
    // 覆盖率矩阵 / 深挖 / 缺题追问整套已移除（用户定案：素材出来直接去口语页练，
    // 串题在练题时按需进行）。coverage 数据仍在生成时随卡产出，供口语页串题提示使用。
    // 人设卡
    /* 10-23 T-017c：人设大块渐变 → 一条横向人物条（≤72px）。
       右侧「改人设」只做一件事：切回问卷态 —— 人设输入框就在第 1 步，答案全在
       store.persona / answers 里，回去就能改，不需要另开一套编辑框。 */
    if(store.persona){
      const p = store.persona;
      const tags = [].concat((p.values || []).map(v => '<span class="pp-tag">' + escapeHtml(v) + '</span>'), (p.traits || []).map(t => '<span class="pp-tag">' + escapeHtml(t) + '</span>'));
      h += '<div class="mat-persona mat-card"><h3>人设</h3>'
        + '<div class="pp-line">' + (p.city ? escapeHtml(p.city) + ' · ' : '') + escapeHtml(p.identity || '（未提取）') + '</div>'
        + (tags.length ? '<div class="pp-tags">' + tags.join('') + '</div>' : '<div class="pp-tags"></div>')
        + '<button class="pp-edit" id="matEditPersona">改人设</button>'
        + '</div>';
    }
    // 故事卡（T-017c：两列网格；卡头 = 3px 品牌竖条 + 标签行 + 标题）
    /* MAT-BULK-EDIT-1（她：「我刚刚一次性加太多进去，删也删不完」）：
       素材区标题行右边放「批量管理」入口；进批量后同一行换成「全选 / 取消」+
       「删除选中(N)」，删除需二次确认（照本页既有 armed 范式，不用原生 confirm）。 */
    const _mats = (Array.isArray(store.materials) ? store.materials : []).filter(Boolean);
    const _selN = bulkSelArr().length;
    h += '<div class="mat-sec-title mat-bulk-head">'
      + '<span>我的素材 <span class="tag">' + _mats.length + ' 张</span></span>'
      + '<span class="spacer" style="flex:1"></span>'
      + (bulkMode
        ? '<button class="mat-mini" id="matBulkAll">' + (_selN && _selN === _mats.length ? '取消全选' : '全选') + '</button>'
          + '<button class="mat-mini danger' + (bulkArmed ? ' armed-danger' : '') + '" id="matBulkDel"' + (_selN ? '' : ' disabled') + '>'
          + (bulkArmed ? '确认删除 ' + _selN + ' 张？' : '删除选中' + (_selN ? '（' + _selN + '）' : '')) + '</button>'
          + '<button class="mat-mini" id="matBulkExit">完成</button>'
        : (_mats.length > 1 ? '<button class="mat-mini" id="matBulkEnter">批量管理</button>' : ''))
      + '</div>';
    h += '<div class="mat-mgrid" id="matMGrid">';
    (Array.isArray(store.materials) ? store.materials : []).forEach((m, i) => {
      if(!m) return;
      const isEditing = (editing === i);
      // 卡头标签行：★ 最熟（pinned）+ 能串 N 道当季题（coverage 是现成数据，不新算）
      const covN = Array.isArray(m.coverage) ? m.coverage.length : 0;
      const meta = (m.pinned ? '<span class="mm star">★ 最熟 · 已置顶</span>' : '')
        + (covN ? '<span class="mm">能串 ' + covN + ' 道当季题</span>' : '');
      const picked = bulkMode && m.id != null && bulkSel.has(m.id);
      h += '<div class="mat-mat mat-card' + (isEditing ? ' open' : '') + (picked ? ' mat-picked' : '') + '" data-i="' + i + '">'
        + '<div class="mat-mat-head" data-toggle="' + i + '">'
        + (bulkMode ? '<span class="mat-ck' + (picked ? ' on' : '') + '" data-ck="' + escapeHtml(m.id == null ? '' : m.id) + '" role="checkbox" aria-checked="' + (picked ? 'true' : 'false') + '" tabindex="0"></span>' : '')
        + '<span class="mat-mat-title">' + escapeHtml(m.title || '未命名') + '</span>'
        + (meta ? '<span class="mat-mat-meta">' + meta + '</span>' : '')
        + '<span class="mat-caret">▶</span></div>'
        + '<div class="mat-body">';
      if(isEditing){
        h += '<div class="mat-sub">标题</div><input class="mat-edit-input" data-edit-title="' + i + '" value="' + escapeHtml(m.title || '') + '">'
          + (m.storyEn != null ? '<div class="mat-sub">英文可背（连贯小故事）（若你录入的是纯英文，系统自动保留你的原文句式结构，不做改写）</div><textarea class="mat-edit-input mat-edit-area" data-edit-story="' + i + '" placeholder="英文小故事…">' + escapeHtml(m.storyEn) + '</textarea>' : '')
          + (m.logicZh != null ? '<div class="mat-sub">中文逻辑链</div><textarea class="mat-edit-input mat-edit-area" data-edit-logic="' + i + '" placeholder="中文逻辑…">' + escapeHtml(m.logicZh) + '</textarea>' : '')
          + '<div class="mat-edit-hint">保存后会<b>直接覆盖</b>这张素材，旧内容不再保留；骨架（最小背诵集）保存后自动从正文重新抽取。</div>'
          + '<div class="mat-mat-actions"><button class="mat-mini btn-save" data-save="' + i + '">保存</button><button class="mat-mini" data-cancel="' + i + '">取消</button></div>';
      } else {
        // design/68 万能句内嵌：新口径卡 goldenEn ⊆ storyEn → 正文按句加粗、无独立万能句框；
        // 旧数据卡（goldenEn 与正文互斥）保持旧样式，老卡不受影响。
        const golden68 = Array.isArray(m.goldenEn) ? m.goldenEn.map(g => String(g || '').trim()).filter(Boolean) : [];
        const story68 = String(m.storyEn || '');
        const normEn = t => String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
        const storyNorm68 = normEn(story68);
        const embedded68 = golden68.filter(g => { const k = normEn(g); return k.length >= 8 && storyNorm68.indexOf(k.slice(0, 40)) !== -1; });
        const inline68 = story68 && embedded68.length >= 2;
        let storyHtml68 = '';
        if(story68){
          if(inline68){
            const sents = story68.match(/[^.!?]+[.!?]+[\"'\u201d\u2019)]*\s*|[^.!?]+$/g) || [story68];
            storyHtml68 = sents.map(s => {
              const hit = embedded68.some(g => normEn(g) === normEn(s));
              return hit ? '<b>' + escapeHtml(s.trim()) + '</b>' : escapeHtml(s);
            }).join(' ');
          } else {
            storyHtml68 = escapeHtml(story68);
          }
        }
        // design/86 骨架层：正文之前先展示最小骨架（5~7 句原句，优先背诵的最小集合）
        const spine86 = Array.isArray(m.spineEn) ? m.spineEn.filter(x => String(x || '').trim()) : [];
        if(story68 && spine86.length){
          h += '<div class="mat-sub">最小骨架 · 先背这些（' + spine86.length + ' 句）</div><div class="mat-spine">'
            + spine86.map((s, si) => '<div class="mat-spine-line"><span class="mat-spine-n">' + (si + 1) + '</span><span>' + escapeHtml(s) + '</span></div>').join('')
            + '</div>';
        }
        h += (story68 ? '<div class="mat-sub">完整故事 · 展开润色</div><div class="mat-story-en">' + storyHtml68 + '</div>' : '')
          + (!inline68 && golden68.length ? '<div class="mat-sub">万能句（任何题都能套，优先背）</div><div class="mat-story-en">' + golden68.map(g => '<b>' + escapeHtml(String(g)) + '</b>').join('<br>') + '</div>' : '')
          + (m.logicZh ? '<div class="mat-sub">中文逻辑链</div><div class="mat-logic">' + logicList68(m.logicZh) + '</div>' : '')
          // T-017c 布局：左「展开完整故事 · 删除」，右「更改」。
          // ⚠️ data-pin / data-regen-all / data-del / data-edit 全部原位保留 —— 只是换了排列位置。
          + '<div class="mat-mat-actions">'
            + '<button class="mat-mini" data-expand="' + i + '">展开完整故事</button>'
            + '<button class="mat-mini' + (m.pinned ? ' mat-pin-on' : '') + '" data-pin="' + i + '">' + (m.pinned ? '已置顶最熟 · 取消' : '置顶为最熟') + '</button>'
            + '<button class="mat-mini danger" data-del="' + i + '">删除</button>'
            + '<span class="spacer"></span>'
            + '<button class="mat-mini" data-edit="' + i + '">更改</button>'
          + '</div>';
      }
      h += '</div></div>';
    });
    h += '</div>';   // /#matMGrid
    // v7.2 细节碎片库：串题时她补的 / AI 代补的细节自动沉淀在这里，之后任何题串题都自动复用
    const bits86 = Array.isArray(store.detailBits) ? store.detailBits.filter(b => b && (b.en || b.zh)) : [];
    if(bits86.length){
      h += '<div class="mat-sec-title">记住的细节碎片 <span class="tag">' + bits86.length + ' 条 · 串题自动复用</span></div>';
      h += '<div class="mat-shortwarn" style="background:var(--card);">串题时补过的细节都在这里，其他题自动复用。'
        + '<div style="margin-top:8px">' + bits86.map(b =>
          '<div class="sp-slot-row" style="display:flex;align-items:flex-start;gap:6px;margin-bottom:4px"><span style="flex:1">'
          + (b.en ? escapeHtml(b.en) : '') + (b.en && b.zh ? ' <span style="opacity:.65">（' + escapeHtml(b.zh) + '）</span>' : (b.zh ? escapeHtml(b.zh) : ''))
          + '</span><button class="mat-mini danger" data-delbit="' + escapeHtml(b.id || '') + '">删</button></div>').join('')
        + '</div></div>';
    }
    // 行动
    /* 15:45 她拍板：结果页底部加第三个按钮「＋ 添加素材」。点开一个弹层，里面：
       ① 大文本框粘自己的文字 ② 两个选择 —— 「直接加上去」（自己的文字原样作为一张素材卡）
       ③「AI 智能生成素材」（把刚粘的文字整理成故事卡 + 算能串哪些题）。
       她原话：「自己写一些素材，然后点击AI可以自动帮我整理成几个万能素材，然后给我套」+
       「加一些我自己的文字素材，直接加上去或者AI智能生成素材，都行」。 */
    h += '<div class="mat-actions mat-result-acts mat-card">'
      + '<a class="btn btn-primary" href="speaking.html">去练口语 →</a>'
      + '<button class="mat-add" id="matRegen">↻ 重新填写 / 生成</button>'
      + '<button class="mat-add" id="matAddMatToggle" aria-expanded="false" aria-controls="matAddMatBody">＋ 添加素材</button>'
      + '</div>'
      + '<div class="mat-import-body" id="matAddMatBody" hidden>'
        + '<div class="mat-q-hint">把你自己写的<b>任何文字</b>粘进来（中文、英文、中英混着都行）。然后选一种加法：</div>'
        + '<textarea id="matAddMatText" rows="8" placeholder="把你写的素材粘在这里，一段一段分开写（空两行分段更清楚）…"></textarea>'
        + '<div class="mat-char" id="matAddMatChar"></div>'
        + '<div class="mat-actions mat-add-mat-acts">'
          + '<button class="btn btn-ghost" id="matAddRaw" disabled>直接加上去</button>'
          + '<button class="btn btn-primary" id="matAddAI" disabled>AI 智能生成素材</button>'
        + '</div>'
        + '<div class="mat-import-tip"><b>直接加上去</b>：把你这段文字原样做成一张素材卡，不改一个字（适合你只想存起来、以后自己再改）。<br>'
          + '<b>AI 智能生成素材</b>：AI 把它整理成能背的英文故事，并算出能串当季题库的哪些题。'
          + '只会重新组织、合并、补过渡，<b>不会编造你没写过的经历</b>；纯英文段落按原样保留、一字不改。</div>'
      + '</div>';
    root.innerHTML = '<div class="mat-page">' + h + '</div>';
    // v7.2 删除单条细节碎片
    root.querySelectorAll('[data-delbit]').forEach(b => {
      b.onclick = () => {
        const id = b.dataset.delbit;
        store.detailBits = (store.detailBits || []).filter(x => (x.id || '') !== id);
        saveStore();
        render();
        toast('已删除该细节碎片');
      };
    });

    // 换季重映射：deepDigCoverage 内部逐卡落库并更新 store.bankVersion，完成后重渲横幅自然消失。
    // remapBusy 防重复点击/软导航重渲后重复触发；进度显示走 remapProgress（不整页重渲）。
    const remapBtn = $('#matRemapBtn');
    if(remapBtn) remapBtn.onclick = async () => {
      if(remapBusy) return;
      remapBusy = true;
      try{
        remapProgress(0, (store.materials || []).filter(m => m && (m.coverage || []).length).length);
        await deepDigCoverage(false);
      } finally{ remapBusy = false; render(); }
    };

    /* ---------- MAT-BULK-EDIT-1 批量删除 ---------- */
    const _bulkEnter = document.getElementById('matBulkEnter');
    if(_bulkEnter) _bulkEnter.onclick = () => { ensureMatIds(); bulkMode = true; bulkSel.clear(); bulkArmed = false; render(); };
    const _bulkExit = document.getElementById('matBulkExit');
    if(_bulkExit) _bulkExit.onclick = () => { bulkReset(); render(); };
    const _bulkAll = document.getElementById('matBulkAll');
    if(_bulkAll) _bulkAll.onclick = () => {
      const ids = (store.materials || []).map(m => m && m.id).filter(x => x != null);
      if(bulkSelArr().length === ids.length) bulkSel.clear();
      else ids.forEach(id => bulkSel.add(id));
      bulkArmed = false;
      render();
    };
    const _bulkDel = document.getElementById('matBulkDel');
    if(_bulkDel) _bulkDel.onclick = () => {
      const ids = bulkSelArr();
      if(!ids.length) return;
      if(!bulkArmed){ bulkArmed = true; render(); return; }   // 第一次点 = 上膛，第二次才真删
      // 墓碑：批量删也要写，否则云端/另一份残留会把卡并回来（同单张删除口径）
      store.deletedIds = store.deletedIds || [];
      ids.forEach(id => { if(!store.deletedIds.includes(id)) store.deletedIds.push(id); });
      store.materials = (store.materials || []).filter(m => m && !ids.includes(m.id));
      store.materialsEpoch = Date.now();
      saveStore();
      if(DATA.settings.autoSync && DATA.settings.syncCode && typeof cloudUpload === 'function') cloudUpload(true);
      const n = ids.length;
      bulkReset();
      render();
      toast('已删除 ' + n + ' 张素材');
    };
    // 勾选：点卡片头部或方块都行；批量态下卡头不再展开/收起（避免误触把卡全展开）
    root.querySelectorAll('[data-ck]').forEach(el => {
      const pick = () => {
        const id = el.dataset.ck;
        if(id == null || id === '') return;
        if(bulkSel.has(id)) bulkSel.delete(id); else bulkSel.add(id);
        bulkArmed = false;
        render();
      };
      el.onclick = (e) => { e.stopPropagation(); pick(); };
      el.onkeydown = (e) => { if(e.key === ' ' || e.key === 'Enter'){ e.preventDefault(); pick(); } };
    });
    if(bulkMode){
      // 批量态：点卡头 = 勾/取消勾（她一次加了太多张，得能整块点，不能只点那个小方块）
      root.querySelectorAll('[data-toggle]').forEach(el => {
        el.onclick = () => {
          const card = el.closest('.mat-mat');
          const ck = card && card.querySelector('[data-ck]');
          if(ck) ck.click();
        };
      });
    }
    // T-017c：「展开完整故事」= 卡头点击同效（只切 class，不重渲，编辑中的内容不会闪）
    root.querySelectorAll('[data-expand]').forEach(b => {
      b.onclick = () => { const card = b.closest('.mat-mat'); if(card) card.classList.toggle('open'); };
    });
    // T-017c：「改人设」= 回问卷态（人设输入框在第 1 步，答案都在 store 里，回去直接改）
    const ppEdit = $('#matEditPersona');
    if(ppEdit) ppEdit.onclick = () => { mode = 'q'; shortWarned = false; render(); };
    root.querySelectorAll('[data-regen-all]').forEach(b => {
      b.onclick = () => { generate(); };
    });
    // 「置顶为最熟」：标记 + 置顶排序——speaking 页 aiStoryLink 按此顺序取材（排最前的最熟）
    root.querySelectorAll('[data-pin]').forEach(b => {
      b.onclick = () => {
        const i = +b.dataset.pin;
        const m = store.materials[i];
        if(!m) return;
        m.pinned = !m.pinned;
        if(m.pinned){
          // 置顶卡移到最前（保持相对顺序），数组顺序即素材优先级
          store.materials = store.materials.filter(x => x && x.pinned).concat(store.materials.filter(x => !x || !x.pinned));
        }
        saveStore();
        if(DATA.settings.autoSync && DATA.settings.syncCode && typeof cloudUpload === 'function') cloudUpload(true);
        render();
        toast(m.pinned ? '已置顶为最熟素材（AI 串题时优先使用）' : '已取消置顶');
      };
    });
    // 删除卡：两步 armed 确认（design/86 §7.1，照 words.js 范式）——原生 confirm 弹窗体验差且会打断软导航
    root.querySelectorAll('[data-del]').forEach(b => {
      b.onclick = () => {
        if(b.dataset.armed === '1'){
          const i = +b.dataset.del;
          const m = store.materials[i];
          // 记录删除墓碑：即使云端/另一份仍残留该卡，合并时也会按 id 过滤掉，避免"删了又回来"
          if(m && m.id != null){ store.deletedIds = store.deletedIds || []; if(!store.deletedIds.includes(m.id)) store.deletedIds.push(m.id); }
          store.materials.splice(i, 1);
          saveStore();
          // 删除后立即上传云端，让墓碑随同步传播，避免旧卡从云端合并回来
          if(DATA.settings.autoSync && DATA.settings.syncCode && typeof cloudUpload === 'function') cloudUpload(true);
          render();
          return;
        }
        b.dataset.armed = '1';
        b.textContent = '确认删除？';
        b.classList.add('armed-danger');
        setTimeout(() => {
          if(!b.isConnected) return;   // 定时器回调判空：期间重渲/离页则放弃还原
          delete b.dataset.armed;
          b.textContent = '删除';
          b.classList.remove('armed-danger');
        }, 3000);
      };
    });
    // 「更改」：进入编辑态
    root.querySelectorAll('[data-edit]').forEach(b => {
      b.onclick = () => { editing = +b.dataset.edit; render(); };
    });
    // 「取消」：丢弃改动，退出编辑态
    root.querySelectorAll('[data-cancel]').forEach(b => {
      b.onclick = () => { editing = -1; render(); };
    });
    // 「保存」：把改后的内容直接覆盖原素材（不新增、不保留旧内容）
    root.querySelectorAll('[data-save]').forEach(b => {
      b.onclick = () => {
        const i = +b.dataset.save;
        const m = store.materials[i];
        if(!m) return;
        const card = b.closest('.mat-mat');
        const titleEl = card.querySelector('[data-edit-title]');
        const storyEl = card.querySelector('[data-edit-story]');
        const logicEl = card.querySelector('[data-edit-logic]');
        // 直接原地覆盖原素材：id 不变，只更新内容；旧内容不再保留
        m.title = (titleEl ? titleEl.value.trim() : '') || m.title || '未命名';
        m.storyEn = storyEl ? storyEl.value : (m.storyEn || '');
        m.logicZh = logicEl ? logicEl.value : (m.logicZh || '');
        // design/86 5.3：正文被改写 → 骨架自动从新正文重新抽取（不信任旧 spineEn）
        m.spineEn = computeSpine(m.storyEn, null);
        m.updatedAt = Date.now();
        editing = -1;
        saveStore();
        if(DATA.settings.autoSync && DATA.settings.syncCode && typeof cloudUpload === 'function') cloudUpload(true);
        render();
        toast('已保存（覆盖原素材）');
      };
    });
    $('#matRegen').onclick = () => { mode = 'q'; shortWarned = false; render(); };
    bindAddMaterial(root);
  }

  /* ================================================================
     10/4 15:45 她拍板：素材卡结果页底部第三个按钮「＋ 添加素材」
     —— 场景：她自己也写了一些素材，想加进这个素材库里。
     —— 两种加法（她原话「直接加上去或者 AI 智能生成素材，都行」）：
        ① 直接加上去：她的文字**原样做成一张素材卡**，一字不改（不调 AI、不花额度）
        ② AI 智能生成：粘进来的文字交给 AI 整理成能背的英文故事 + 算 coverage
     —— 与「导入整理」入口的区别：那个是**整库替换**（她要的是自己的素材当唯一真源），
        这个是**追加**（已有素材保留，她新写的补进去）。两者共用 tryBatch 的 import 口径。
     ⚠️ store.materials 是数组，追加不覆盖；不写 plan / 不答题 / 不填人设。 */
  let addMatBusy = false;
  function bindAddMaterial(root){
    const tg = $('#matAddMatToggle'), body = $('#matAddMatBody');
    const ta = $('#matAddMatText'), cnt = $('#matAddMatChar');
    const bRaw = $('#matAddRaw'), bAI = $('#matAddAI');
    if(!tg || !body || !ta) return;
    tg.onclick = () => {
      const open = body.hidden;
      body.hidden = !open;
      tg.setAttribute('aria-expanded', open ? 'true' : 'false');
      if(open) setTimeout(() => ta.focus(), 60);
    };
    const paint = () => {
      const n = String(ta.value || '').trim().length;
      if(cnt) cnt.textContent = n ? ('已写 ' + n + ' 字 · ' + splitImportedText(ta.value).length + ' 段') : '';
      if(bRaw) bRaw.disabled = n < 1;
      if(bAI) bAI.disabled = n < 10;
    };
    ta.addEventListener('input', paint);
    paint();
    if(bRaw) bRaw.onclick = () => addMaterialRaw(ta.value);
    if(bAI) bAI.onclick = () => addMaterialByAI(ta.value);
  }

  /* ① 直接加上去：原样做成素材卡。**零 AI 调用、零额度、零等待。**
     🔴 10/4 15:50 修正：**逐段判定中英**，不是整段一起判 —— 她可能中英混粘，
     整段判会把她那段纯英文塞进「中文逻辑链」栏（storyEn 空着没法背）。 */
  function addMaterialRaw(txt){
    const segs = splitImportedText(txt);
    if(!segs.length){ toast('先写点内容'); return; }
    store.materials = store.materials || [];
    let nEn = 0, nZh = 0;
    segs.forEach((s, i) => {
      const zhCount = (s.match(/[一-鿿]/g) || []).length;
      const isPureEn = s.length > 0 && (zhCount / s.length) < 0.05;
      if(isPureEn) nEn++; else nZh++;
      const firstLine = s.split('\n')[0].trim().slice(0, 24) || ('我的素材 ' + (i + 1));
      store.materials.push({
        title: segs.length > 1 ? (firstLine + '（' + (i + 1) + '）') : firstLine,
        // 纯英文 → storyEn（能直接背）；含中文 → logicZh（等她写完或用 AI 补英文）
        storyEn: isPureEn ? s : '',
        logicZh: isPureEn ? '' : s,
        spineEn: [], goldenEn: [], coverage: [], coverageRate: null,
        pinned: false, _raw: true
      });
    });
    saveStore();
    render();
    toast('已加上 ' + segs.length + ' 张素材卡（原样保存，一个字没改）'
          + (nEn ? '，其中 ' + nEn + ' 段英文已放进「完整故事」' : '')
          + (nZh ? '，' + nZh + ' 段中文放在「中文逻辑链」' : ''));
  }

  /* ② AI 智能生成：追加（不是替换）—— 她已有素材必须保留 */
  async function addMaterialByAI(txt){
    if(addMatBusy) return;
    const segs = splitImportedText(txt);
    if(!segs.length){ toast('先写点内容'); return; }
    addMatBusy = true;
    if(window.AiTask) window.AiTask.start('material');
    const btn = $('#matAddAI'), old = btn ? btn.textContent : '';
    if(btn){ btn.disabled = true; btn.textContent = 'AI 正在整理…'; }
    try{
      const exps = segs.map((s, i) => ({ id: 'AM' + i, title: '我的素材第 ' + (i + 1) + ' 段', raw: s }));
      const res = await genMaterialsBatch(exps, ans('A'), true);   // true = 导入整理口径（禁编造 + 人称归一）
      const stories = (res.stories || []).map((s, i) => { const m = normalizeMaterial(s, i); delete m._goldenDropped; return m; })
                      .filter(m => m && String(m.storyEn || '').trim());
      if(!stories.length) throw new Error('AI 没有整理出可用的素材（内容可能太短，试试多写几段）');
      store.materials = (store.materials || []).concat(stories);   // **追加，不覆盖已有**
      saveStore();
      render();
      toast('AI 整理出 ' + stories.length + ' 个故事，已加到你现有素材后面');
    }catch(e){
      console.error('[materials] 添加素材（AI）失败', e);
      toast('整理失败：' + relayErrMsg(e));
      if(btn){ btn.disabled = false; btn.textContent = old || 'AI 智能生成素材'; }
    }finally{
      if(window.AiTask) window.AiTask.end();
      addMatBusy = false;
    }
  }

  /* ---------- 初始化 ---------- */
  // materials.html：页面加载即渲染（问卷态从 sessionStorage 恢复，填一半刷新不丢视图）
  ready(() => {
    store = loadStore();
    if(_seasonBackfilledGet()) saveStore();   // 10/6：loadStore 里补的季节要落一次盘（云同步/换设备才看得到）
    mode = restoreMode();
    render();
  });
  // 口语页 MAT tab：挂 window.matGen（tab 点击时 init 从 DATA.materials 重载并渲染）
  // 并注册「云同步合并后无缝重渲染」，与旧内嵌版行为对齐
  // deepDig 供程序化调用（深挖已并入生成流程，无手动按钮）
  window.matGen = { init: init, render: render, deepDig: function(){ return deepDigCoverage(false); } };
  try{
    // 她反馈（9/23）：合并触发 init 会把 mode 强设回 result → 填到一半的问卷被打回素材列表。
    // 问卷态原地重渲（答案实时存在 store 里，重渲后照常显示）；其余视图照旧走 init。
    const mergeRender = function(){
      store = loadStore();
      if(mode === 'q'){ render(); return; }
      init();
    };
    window.__hubRenderers = window.__hubRenderers || [];
    if(!window.__hubRenderers.includes(mergeRender)) window.__hubRenderers.push(mergeRender);
  }catch(_){}
})();

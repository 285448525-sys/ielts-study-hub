/* === Universal Speaking Materials Generator (design/86: dynamic funnel questionnaire targeted at the question bank + story skeleton layer + reuse of ready-made English materials) ===
   Input: persona A → AI analyzes the current-season P2 question bank to generate 10~14 funnel-style dynamic question cards (skippable) → ready-made English materials / free-form experience
   Process: DeepSeek merges them into coherent story cards (with the minimal spineEn skeleton), producing coverage per card against the current-season question bank
   Output: persona anchor card + material cards (skeleton / full story / universal sentences / Chinese logic, editable / regenerate / delete)
   Red lines: do not touch the mock series / speaking series / data.js / callRelay; pure frontend + the existing DeepSeek relay.
   🚨 10/4 13:43 P0 (she reported "the generated questions are unrelated to the question bank, related to the material library I built myself last season, and aren't even questions"):
       ① Old-answer prefill has been removed entirely → new cards always start from scratch (all old answers go into _legacy, with a permanent entry on the page for viewing)
       ② SYS_PLAN gets a hard rule "title must be an interrogative that can be answered directly" + frontend ensureQuestionTitle fallback
       ③ Card count 4~8 → 10~14 (must be dense enough to cover the 55 P2 questions)
       ④ P1 is only for the persona card; question generation is purely P2 — getBankP2List keeps filtering P2 only, per her stated stance */
(function(){
  const STORE_KEY = 'ielts_materials_v1';
  /* 🚨 10/4 14:45 P0 second time: after the question-generation algorithm was reworked, **the old plan keeps lingering**.
     Original check was only `plan.bankVersion !== DATA.speakingVersion` (prompts only on season change) — but at 14:00 what changed was
     the **question-generation algorithm** (removing old-answer prefill / card count 4~8→10~14 / title must be an interrogative); the question-bank version did not change (both v15),
     so those 8 old cards in `store.plan` were forever rendered as valid results, and even when she clicked the new button she still saw the old content
     (screenshot evidence: title "Getting to know and getting together with my desk-mate boyfriend", body "the desk-mate became the boyfriend" — all last season's materials).
     Fix: write an **independent algorithm version number PLAN_ALGO** into the plan, judged **independently** from the question-bank version —
     when the algo changes, force a re-generation prompt, and the old plan is judged unusable outright. */
  const PLAN_ALGO = 2;   // 1 = old algorithm (contains prefill contamination); 2 = the algorithm after the 14:45 fix
  const CANON = ['喜欢的城市','水边的地方','难忘的旅行','常在一起的人','户外活动','你拍的照片','让你放松的事','家人','朋友','敬佩的人','帮助者','让我骄傲的人','学会的技能','克服的困难','目标','压力','习惯改变','搬家','电子设备','工具','礼物','离不开的东西','爱好','视频','网上学的','改观的事','喜欢的节目','书','电影','歌','诗','故事','网站','衣服','贵的东西','珍藏','法律','规则','传统','习俗','改变','分歧','犯错','投诉','道歉','尴尬','挑战'];

  /* ===== Built-in platform universal personas (approved by her on 10/2: if you can't come up with your own persona, use these) =====
     Design stance: all of them are written as generic bases that "any P1/P2/P3 question can be mapped onto", containing no real personal information.
     Each item's text contains three angles (personality / growth background / identity tags) — exactly the three things the P ring of the P1 answer skeleton DPF needs,
     and once the test-taker clicks to fill it into the persona card, AI can directly extract these three when assisting material collection to build the answer.
     She will feed in a batch of good universal personas later — just add one entry to this array; zero changes to UI or buttons. */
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

  /* Degraded (design/86): the static questionnaire serves only as an offline fallback reference; the normal questionnaire is dynamically generated by SYS_PLAN from the current-season question bank;
     the normal path no longer renders QUESTIONS. deepDigCoverage still reads the old string answers as auxiliary context (compat with old data). */
  const QUESTIONS = [
    /* On 10/2 she approved: the title is just "Persona Card", not a one-line-intro-style title like "Introduce yourself in one sentence";
       also do not put examples in the hint (the original hint with "e.g.: Hangzhou, third-year computer science..." was explicitly rejected by her),
       the job of giving examples is handed to the mat-persona-note explanation paragraph below. */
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

  /* design/89 SYS_PLAN: dynamic questionnaire planning — real-question anchoring + monologue answering + optional follow-ups (design/86 funnel-version rework).
     After the season changes the question-bank list changes, so the questionnaire must be regenerated; strictly forbidden to treat this constant as a "hard-coded questionnaire".
     The anchor's promptEn/req are backfilled with real values from the question bank by the frontend (AI only outputs the verbatim topic, to prevent fabricated original questions). */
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

  /* === Dynamic extraction of the current-season P2 question bank (P0: replaces the hard-coded CANON old-season snapshot) ===
     Every generation / follow-up uses the real DATA.speaking question bank as the source (auto-follows after a season change);
     only when the question bank is missing does it fall back to the static CANON table (offline / exception fallback). */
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
  let editing = -1;   // Index of the material card currently being "edited"; -1 means none
  /* MAT-BULK-EDIT-1 (her exact words on 10-29 "I just added too many in one go, couldn't even finish deleting them, too many, couldn't keep up with the deleting"):
     selection set and confirmation state for batch deletion. The selection set stores **ids**, not indices — after deleting a batch, all indices shift forward,
     storing indices would delete the wrong ones; old data may lack ids (only filled in at generation time), so backfill them before entering batch mode (ensureMatIds). */
  let bulkMode = false;
  let bulkSel = new Set();
  let bulkArmed = false;
  let shortWarned = false;   // P2: quality-check soft threshold — the short-answer warning pops only once, after that clicking generate passes directly
  let planLoading = false;   // design/86: dynamic questionnaire planning in progress (renders a loading state, to prevent duplicate clicks)
  let planDone = false;      // Whether this round's doPlan actually produced usable question cards (the workbench uses this to decide whether it can proceed to step 2)
  let planError = '';        // This round's failure reason (the workbench shows a persistent prompt and a retry entry)
  window.matPlanStatus = () => ({ ok: planDone, error: planError, loading: planLoading, freeMode: !!freeMode });
  let freeMode = false;      // design/86: planning-failure fallback — free-entry mode (can generate without depending on the plan)

  /* ===== Season-change detection (10/6) =====
     The criterion switches from bankVersion to "season": bankVersion increments on every question-bank edit (frequency adjustments, adding a few questions also count),
     using it as the criterion for "does the material topic-family mapping still apply" → a yellow box pops up on every small update, which is annoying (her words).
     Real invalidation only happens on a **full-season question-bank change** (the topic families are re-shuffled as a batch).
     ⚠️ Old data has no bankSeason field → treat it uniformly as "this season" (the backfill below silently completes it),
        never let this release cause her old materials to suddenly pop a box. */
  function bankSeasonNow(){
    return (typeof SPEAKING_BANK_SEASON !== 'undefined' && SPEAKING_BANK_SEASON) ? SPEAKING_BANK_SEASON : '';
  }
  function isSeasonStale(rec){
    const now = bankSeasonNow();
    if(!now) return false;            // Cannot get the season constant → do not bother her
    const s = rec && rec.bankSeason;
    if(!s) return false;              // Old data: no season field = this season (backfilled by the backfill)
    return s !== now;
  }
  /* Old-data backfill: add the current season into store / plan, **memory only, no prompts at all**.
     ⚠️ Must be hooked into loadStore(), not just init() —
        materials.html's first-screen render goes through that `ready(() => { store = loadStore(); … })` block at the end of the file,
        **which never calls init()** (init() is only called by mergeRender after the cloud-sync merge).
        My first version only added it in init(), and probe testing showed bankSeason was never backfilled (the old-data A scenario produced a false FAIL). */
  /* ⚠️ Don't write it as let — this file is an IIFE; function declarations are hoisted but let is not;
     init() is lazy-loaded and called at any time from the speaking page, and initializing before this line would throw
     "Cannot access '_seasonBackfilled' before initialization" (4-3/4-4 stepped in the same pit).
     Switch to a small read/write function attached to window — function hoisting makes any order safe. */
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
      // design/86 new structure: cards (dynamic-card answers) / customEn (ready-made English materials) / _legacy (old answers kept)
      // The old gaps/followups/uncovered fields are no longer initialized nor consumed (old data silently compatible, deleting user data is strictly forbidden)
      s.answers.extraMore = s.answers.extraMore || [];
      s.answers.cards = s.answers.cards || {};
      s.answers.customEn = s.answers.customEn || [];
      s.answers._legacy = s.answers._legacy || {};
      s.materials = s.materials || []; s.deletedIds = s.deletedIds || [];
      backfillSeason(s);          // 10/6: backfill the season field for old data (no prompt, see the backfillSeason comment)
      return s;
    }
    // One-time migration: import old localStorage data into DATA (cloud sync afterwards)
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
    // The epoch must be stamped on the "store about to be written" (a fix aligned with the speaking page's old embedded version):
    // A new user's first loadStore() returns a new object not yet attached to DATA.materials; if the epoch is stamped on
    // DATA.materials and then the whole object is replaced, the materials saved on first save have no epoch → the cloud merge does not
    // take the "newer side replaces wholesale" branch, and "deleted but merged back" appears.
    if(store && typeof store === 'object') store.materialsEpoch = Date.now();
    DATA.materials = store; hubSave();
  }
  function ans(id){ return (store.answers[id] || '').trim(); }

  /* Dual rendering-container adaptation: materials.html uses #matRoot; the speaking page's MAT tab uses #matView */
  function rootEl(){ return $('#matRoot') || $('#sptMatLegacy') || $('#matView'); }
  function init(){
    store = loadStore();
    // 10/6: old materials have no bankSeason → silently backfill with the current season (**no prompt**), save to disk once after backfilling
    if(_seasonBackfilledGet()) saveStore();
    // Self-healing from the 9/19 incident: the old version once saved AI-failure placeholder cards (empty storyEn, logicZh = the questionnaire verbatim, _fallback:true) as materials.
    // If the material set is 100% placeholder cards → clear back to the questionnaire state (the content is fully regenerable from the questionnaire answers, zero loss);
    // saveStore stamps a new materialsEpoch, and the old junk batches in the cloud are overwritten per the "newer side replaces wholesale" branch, so they won't merge back.
    if(store.materials.length && store.materials.every(m => m && m._fallback)){
      store.materials = [];
      if(store.persona && store.persona._fallback) store.persona = null;
      saveStore();
    }
    mode = restoreMode();
    render();
  }

  /* View-state restoration: filling in the questionnaire and then getting bounced back to the list by a full-page refresh (SW update / manual refresh) was one of the interruptions she reported.
     Questionnaire state is recorded in sessionStorage; when a plan exists, refresh returns automatically to the questionnaire (all answers are in DATA.materials.answers, zero loss). */
  function restoreMode(){
    let saved = null;
    try{ saved = sessionStorage.getItem('hub_mat_mode'); }catch(e){}
    if(saved === 'q' && store.plan && Array.isArray(store.plan.cards) && store.plan.cards.length) return 'q';
    return store.materials.length ? 'result' : 'q';
  }


  /* ═══ MAT-INTRO-1 (10-25): intro screen for first entry ═══
     At 15:0x she said "the question-chain intro can pass" + "the member-only generation button must be designed well".
     🔴 Trigger: no material cards (store.materials is empty) and "skip into the flow" was not clicked this session.
     🔴 The current-season P2 card count is counted from DATA.speaking (not hard-coded); story count and per-card question coverage have no hard-coded caps.
     🔴 Price is not hard-coded: read from window.Pricing.VIP_PLANS, and if unavailable hide the whole block (prefer not to show rather than invent prices). */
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

  /* SHELL-UNIFY-1119: material-page-specific intro screen. Hooked only to #matRoot; the speaking page's MAT tab still uses the old template. */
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
      return n || 52;   /* Fallback 52: don't show 0 when DATA is not ready yet */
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
    /* MAT-INTRO-1: the selector for the hardened copy of the export tool all start with .mi-page (to raise specificity and override site-global rules),
        so this wrapper layer is required; otherwise the 1:1 baseline cannot find the root node. */
    var h = MI_INTRO_HTML;
    /* Question-card count replaced with the measured value (the __MI_P2__ in the template is only a placeholder; at runtime DATA.speaking is the source) */
    try{ h = h.replace(/__MI_P2__/g, miCountP2()); }catch(e){}
    var price = miPriceText();
    if(price){ h = h.replace('__MI_PRICE__', price); }
    else { h = h.replace(/<span class="mi-price">__MI_PRICE__<\/span>/, ''); }
    return '<div class="mi-page">' + h + '</div>';
  }
  /* Switching between the intro screen ↔ result state / questionnaire state: when the intro screen is shown, hide the original container's content */
  function showIntro(root){
    /* Material-page-specific new intro; the speaking page's MAT tab reuses the old MI_INTRO_HTML, kept as-is */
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
      /* Main button: enters the original flow (persona card → questionnaire → generate). Do not gate membership here. */
      if(t.closest('#startGen')){
        ev.preventDefault();
        root.__miIntro = false;
        try{ sessionStorage.setItem('hub_mat_intro_skip', '1'); }catch(e){}
        mode = store.plan && Array.isArray(store.plan.cards) && store.plan.cards.length ? 'q' : 'q';
        render();
        return;
      }
      /* "See membership" → the existing navigation method (no new window opened) */
      if(t.closest('#goVip')){
        ev.preventDefault();
        if(typeof hubSoftGo === 'function'){ hubSoftGo('vip.html'); }
        else { location.href = 'vip.html'; }
        return;
      }
      /* Existing materials → return to the result state */
      if(t.closest('#backRes')){
        ev.preventDefault();
        root.__miIntro = false;
        mode = 'result';
        render();
        return;
      }
    });
  }
  /* ---------- render dispatch ---------- */
  function render(){
    const root = rootEl(); if(!root) return;
    try{ sessionStorage.setItem('hub_mat_mode', mode); }catch(e){}
    /* MAT-INTRO-1: no material cards, and "generate my question-chain cards" was not clicked this session → show the intro screen first.
        Once clicked, render enters the original flow (the intro screen does not repeatedly block the way). */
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

  /* ---------- Questionnaire page (design/86 dynamic funnel questionnaire) ---------- */
  function renderQuestionnaire(root){
    /* Planning in progress: spinner state */
    if(planLoading){
      root.innerHTML = '<div class="mat-loading"><div class="mat-spinner"></div>正在分析当季题库、设计你的专属问题…（约 10~20 秒）</div>';
      return;
    }
    const plan = store.plan;
    const bankLive = !!(DATA.speaking && DATA.speaking.length);
    /* 🚨 14:45: plans from the old algorithm are judged unusable outright (judged **independently** from the question-bank version).
       What changed at 14:00 was the question-generation algorithm, not the question bank → the bankVersion check is always false → the old plan keeps lingering,
       and the "Getting to know my desk-mate boyfriend" card in her screenshot came exactly from this. */
    const _hasPlan = !!(plan && Array.isArray(plan.cards) && plan.cards.length);
    const planAlgo = plan ? (plan.algo || 1) : 0;
    const algoStale = _hasPlan && planAlgo !== PLAN_ALGO;
    const hasPlan = _hasPlan && !algoStale;
    /* 10/4 02:00 question-bank page version A (she authorized the choice at 01:10, chose A = clean zoning, minimal changes)
       ① The top "mat-intro green bar" + "mat-why light-green block" sit tightly stacked and read as repeating the same thing → merge into one paragraph:
          intro in one line + "Why fill in the persona first?" collapsed (only expands when clicked, those 8 lines)
       ② The entry for existing materials (originally matBackToResult below) moves to the very top (she approved "always at the top") */
    /* 10-23 T-017a: the explanation bar degrades to a thin strip (design spec ≤52px), so the copy is compressed to fit one line;
       the full explanation is in the left column's "Why fill in the persona first?" card, here only one line "what this flow is". */
    let h = '<div class="mat-intro">先填<b>人设</b>，AI 读<b>当季题库</b>出题，你中文讲一遍，'
      + '再合成长久可复用的<b>串题故事</b>。</div>';
    /* 10-23 T-017a: "Why fill in the persona first?" was originally at the end of this explanation bar, the collapsible body right below it ——
       the design spec moves the whole paragraph into the left column's explanation card, so no button is left here (the same passage shouldn't appear twice).
       ⚠️ The collapsible body with id="matWhyBody" below and its binding are **kept as-is**,
          they are the fallback for old links / deep links, deleting them would add one more null check in the JS. */
    // ② Entry for existing material cards: moved to the very top of the page (she approved "always at the top" at 00:57)
    if(store.materials && store.materials.length){
      h += '<div style="margin:-2px 0 10px"><a href="javascript:void(0)" id="matBackToResult" style="color:var(--primary);font-weight:600;font-size:13px">← 查看已有素材卡（' + store.materials.length + ' 张）</a></div>';
    }
    // "Why fill in the persona first?" collapsible body (the original mat-why block content, folded in)
    h += '<div class="mat-why-fold" id="matWhyBody" hidden><div class="mat-why-l">人设卡是<b>专门用来串题的</b>——它决定后面出的问题贴不贴你、生成的素材像不像你自己。'
      + '写得越具体、越丰富，后面的问题和故事越贴近真实的你。<br>'
      + '接下来你只要<b>按顺序把十几张卡逐个讲一遍</b>，AI 会把答案合成几个故事——'
      + '这些故事考场上加一两句过渡就能接到很多道真题上，<b>不用准备十篇范文</b>。你不需要知道哪道题对应哪张卡，照着问题讲就行。</div></div>';
    /* 🚨 14:45 P0: the question-generation algorithm was reworked (old plans contain prefill contamination) → a forced re-generation prompt at the top.
       **Coexists with** the season-change prompt **but has higher priority**: a season change only means the question bank changed, this means "the algorithm changed", and all old cards are voided. */
    if(algoStale){
      h += '<div class="mat-shortwarn mat-algo-stale"><b>这批问题是旧版算法出的</b>（会照着你以前填过的内容问，已经不准了）。'
        + '<div class="mat-shortwarn-actions"><button class="btn btn-primary" id="matReplanBtn">按当前题库重新出题</button>'
        + '<span class="mat-shortwarn-tip">你以前填的内容不会丢，会收进下面的「我以前填过什么」里</span></div></div>';
    }
    // Season-change banner (4.5): the plan was generated from the old question bank → prompt manual question re-generation (no automatic re-planning, to avoid interrupting filling)
    if(hasPlan && bankLive && isSeasonStale(plan)){
      h += '<div class="mat-shortwarn" id="matPlanStale"><b>口语题库已换季</b>，当前问题是按旧题库出的。<div class="mat-shortwarn-actions"><button class="btn btn-primary" id="matReplanBtn">按新题库重新出题</button><span class="mat-shortwarn-tip">会尽量把你已填的答案迁到新问题里</span></div></div>';
    }
    // Offline / question-bank missing warning (4.4.3)
    if(hasPlan && plan.isFallback){
      h += '<div class="mat-shortwarn">当前离线或题库缺失，下面的问题基于通用题类生成、不保证是当季题；联网后点「重新分析题库出题」获取对症问题。</div>';
    }
    // Persona card A (fixed) — one of the three steps
    // 🚨 10/4 13:43 she approved: the persona card is **prepared specifically for P1** (P2 can be chained where possible, but mainly chains P1) → state it explicitly on the card.
    h += '<div class="mat-sec-title"><span class="mat-step-n">1</span>人设卡 <span class="tag">必答</span>'
      + '<span class="mat-sec-note" style="font-weight:400;font-size:12.5px;color:var(--text-2,#6b7280);margin-left:8px">主要用来串 P1</span></div>';
    h += qCard('A');
    // Built-in platform universal personas: if you can't come up with your own, click one to fill it in, and you can keep editing afterwards
    h += '<div class="mat-presets"><div class="mat-presets-t">想不出来？先用一个底子，再改成你的。</div>'
      + '<div class="mat-presets-row">'
      + PERSONA_PRESETS.map((p, i) => '<button class="mat-mini" type="button" data-preset="' + i + '"' + (p.fit ? ' title="能撑的题：' + escapeHtml(p.fit) + '"' : '') + '>' + escapeHtml(p.name) + '</button>').join('')
      + '</div></div>';
    // 10/1 UI polish: with hasPlan, the button is demoted to secondary (the main action is "generate my own materials" below)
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
      /* 4.7.1 fallback: free-entry mode on planning failure / no Key (generates without depending on the plan).
         ⚠️ 14/45: **must be placed before algoStale** — after a generation failure the plan is still stale,
         if the stale branch comes first, this freeMode block never executes (my first version stepped in this). */
      h += '<div class="mat-sec-title">自由填写经历 <span class="tag">至少 1 段</span></div>';
    } else if(algoStale){
      /* 14/45: plans from the old algorithm are never rendered. **But first move its answers into the archive** ——
         otherwise when she clicks "regenerate questions", answers.cards gets cleared and this content is truly gone (violates "silent discarding is strictly forbidden"). */
      harvestLegacyFromStalePlan(plan);
      saveStore();
      h += '<div class="mat-empty-tip">下面是按<b>当前题库</b>重新出的问题。点上面的「按当前题库重新出题」生成。</div>';
    }
    // Ready-made English materials block (design/86 change three)
    h += '<div class="mat-sec-title"><span class="mat-step-n">2</span>复用我背过的英文素材 <span class="tag">选填</span></div>';
    h += '<div class="mat-q"><div class="mat-q-hint">英文原文会原样保留。</div>';
    (store.answers.customEn || []).forEach(x => {
      h += '<textarea data-en="' + x.id + '" placeholder="粘贴一段英文原文…（原样保留，不会改写）">' + escapeHtml(x.text || '') + '</textarea>'
        + '<div class="mat-char" data-enchar="' + x.id + '"></div>'
        + '<div style="text-align:right;margin:2px 0 8px"><button class="mat-mini danger" data-del-en="' + x.id + '">删除本段</button></div>';
    });
    h += '<button class="mat-add" id="matAddEn">＋ 添加一段英文原文</button></div>';

    // Free-form experience (extraMore kept)
    (store.answers.extraMore || []).forEach(x => { h += qCard(x.id, true); });
    h += '<div class="mat-actions"><button class="mat-add" id="matAdd">＋ 添加一段经历</button></div>';

    // Old-answer archive area (at 13:46 she said: "the 8 old cards I filled in before must not be fully deleted; clicking should show some of what was filled in before")
    //  → promoted to a **permanent clickable entry** (originally only rendered a <details> when content existed; after a season change, once new cards were filled, the old content became unfindable)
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

    /* ===== Added per her approval at 10/4 15:30: import materials I already have → AI organizes them into universal materials =====
       Scenario (her words): "I myself may already have a set of prepared materials, so I don't need this platform to generate materials for me".
       **Separate entry, bypassing the persona and the questionnaire** — no answering, no persona filling, paste directly → AI organizes.
       The input is scattered Chinese-English mixed text (sentences / paragraphs / notes / model essays she has accumulated all work);
       the output is fully isomorphic to "generate my own materials" (several story cards + coverage + spineEn + goldenEn),
       reusing the same SYS_MAT rules and the normalizeMaterial / collectBatch / mergeBatch pipeline, zero new rules. */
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

    /* ===== 10-23 T-017a two-column skeleton (she approved: follow the design spec) =====
       Left column 268px: three-step progress bar + "Why fill in the persona first?" explanation card;
       right column main area: persona card / reuse English materials / import existing materials / generate.
       ⚠️ Only add the wrapper layer: all ids / data-* / event bindings stay as-is — which layer wraps them does not affect the querySelector calls below. */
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
    // (The original root.innerHTML = h has been replaced by the two-column skeleton above; don't revert it)

    /* ---- Bindings ---- */
    // Persona A / free-form experience extraMore (kept from the original textarea pipeline)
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
    // Ready-made English materials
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
    // Dynamic card interaction (click-type uniformly re-renders; text-type only saves without re-rendering)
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
    /* 10-23 T-017b: clicking the card header toggles expand/collapse. Only toggle the DOM class and hidden, do not re-render ——
       re-rendering would flash away input-box content that was already typed but not yet blurred. */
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
    /* "Expand all / Collapse all" — toggles all in one go, then changes the button wording per the current state */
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
    // 10/2 built-in platform universal personas: click to fill that preset into the persona card input box (no auto-submit, so she can see it clearly and edit)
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
        // mono monologue: auto-grow + character-count hint
        if(ta.tagName === 'TEXTAREA'){
          ta.style.height = 'auto';
          ta.style.height = (ta.scrollHeight + 2) + 'px';
          if(k === 'mono'){
            const mc = document.querySelector('[data-monochar="' + cid + '"]');
            if(mc) mc.textContent = monoCounterTip(ta.value);
          }
        }
        // multi card "other" self-fill: text merged into the array (checked items kept, overwriting the whole key is strictly forbidden); radio / text stored directly as a string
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
    // mono monologue initial auto-grow (so restored filled content is not truncated by rows=5)
    root.querySelectorAll('textarea[data-step-card][data-step-k="mono"]').forEach(ta => {
      ta.style.height = 'auto';
      ta.style.height = (ta.scrollHeight + 2) + 'px';
    });
    const backLink = $('#matBackToResult');
    if(backLink) backLink.onclick = () => { mode = 'result'; render(); };
    /* 10/4 02:00 version A: "Why fill in the persona first?" collapse toggle (originally 8 lines always shown → only expands when clicked) */
    const whyT = $('#matWhyToggle'), whyB = $('#matWhyBody');
    if(whyT && whyB){
      whyT.onclick = () => {
        const open = whyB.hidden;
        whyB.hidden = !open;
        whyT.setAttribute('aria-expanded', open ? 'true' : 'false');
        whyT.classList.toggle('on', open);
      };
    }
    // Planning / re-plan
    const pg = $('#matPlanGen');
    if(pg) pg.onclick = () => doPlan(!!(store.plan && Array.isArray(store.plan.cards) && store.plan.cards.length));
    const rp = $('#matReplanBtn');
    if(rp) rp.onclick = () => doPlan(true);
    /* At 10/4 13:46 she approved: old-card content must not be deleted, there must be an entry to look it back up (originally a native <details> collapse,
       after a season change, once new cards were filled the old content became unfindable → changed to a permanent button + explicit hidden toggle). */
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
    // Old-answer copy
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
     10/4 15:30 new feature: import materials I already have → AI organizes them into universal materials
     —— Scenario: she already has a set of prepared materials of her own and doesn't need the platform to generate again.
     —— Separate entry, **bypassing the persona and the questionnaire**: no answering, no persona filling, paste → AI organizes.
     —— The output is isomorphic to "generate my own materials", going straight into store.materials, using the existing material-card rendering
        (editable / regenerate / delete / view coverage in detail), zero new rendering logic.
     Design points: reuse all SYS_MAT rules (merge and dedupe / coverage prefer more rather than less / pure-English kept verbatim /
     structured recitation-card generic recognition / original sentences recited as-is / no forced word count or story count) — imported materials and answered materials **are fundamentally the same thing**,
     only the input source differs, so no separate prompt is created, only a different user wrapper is swapped in. */
  let importBusy = false;
  function splitImportedText(txt){
    // Empty line for paragraph separation; within a single paragraph, also allow splitting again on numbered lines like "1. / 2. / ·", to accommodate her pasting in one big blob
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
    // Panel state stored in store (stays expanded across tab switches / re-renders, not losing what she already pasted)
    tg.onclick = () => {
      const open = body.hidden;
      body.hidden = !open;
      tg.setAttribute('aria-expanded', open ? 'true' : 'false');
      store.answers.importOpen = open;
      saveStore();
      if(open) setTimeout(() => ta.focus(), 60);
    };
    if(store.answers.importOpen){ body.hidden = false; tg.setAttribute('aria-expanded', 'true'); }
    // Text persistence (only stores text, not into DATA.materials.plan; cross-device sync still goes through answers as before)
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
      // Each paragraph wrapped as {title, raw} handed to the same pipeline; title uses "Imported segment N",
      // so the AI has a readable source label in the logicZh / coverage explanations.
      const exps = segs.map((s, i) => ({ id: 'IM' + i, title: '导入第 ' + (i + 1) + ' 段', raw: s }));
      const res = await genMaterialsBatch(exps, ans('A'), true);   // Persona optional (she may not have filled it in); true = import-and-organize mode
      const stories = (res.stories || []).map((s, i) => { const m = normalizeMaterial(s, i); delete m._goldenDropped; return m; })
                      .filter(m => m && String(m.storyEn || '').trim());
      if(!stories.length) throw new Error('AI 没有整理出可用的素材（导入的文字可能太短，试试多粘几段）');
      store.materials = stories;      // Direct replacement = her existing materials are the single source of truth, avoiding new and old mixed together and hard to see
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

  /* Text copy (clipboard API first, execCommand fallback) */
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

  /* Textarea cards for the persona card A / free-form experience extraMore (kept from the QUESTIONS static table fallback)
     10/2: prefer q.ph for the placeholder (persona-card-specific guidance sentence), only fall back to the title when absent. */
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

  /* ---- Dynamic cards: get value / set value ---- */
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
      st.s[k] = (st.s[k] === opt) ? null : opt;   // Click a radio again to deselect
    }
    saveStore();
  }

  /* Dynamic card rendering (4.4.4; design/89: dual-type dispatch for monologue cards and old steps cards, existing old cards untouched)
     10-23 T-017b: the whole card becomes "card header always shown + body collapsed", multiple cards laid out in a two-column grid (task spec §T-017b).
     ⚠️ Collapse state is kept only in memory (_matOpen), always collapsed after refresh — not written into store, no data fields touched. */
  let _matOpen = {};        // Expanded cards as {cardId: true}
  let _matAllOpen = false;  // Global state of the "Expand all" button

  /* One card's numbered block + title row (shared by both card types, to avoid writing two separate card headers) */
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
    // On 10/2 she approved removing the "this card covers N current-season questions" collapsible area: during card filling only tell the experience; the covered question count is used after materials are generated
    // in the speaking page, showing it here is only a distraction. card.topics data is still kept (formatCard
    // still feeds it to the AI when generating materials, and the coverage matrix works as before); this is purely a UI-level removal.
    // Gate logic (she reported on 9/23: answering "didn't go out to play" then still being asked "where did you go" is illogical): a yesno answer of "no" → all subsequent steps of this card collapse,
    // switching back to "yes" restores them (setStepVal re-renders). No cleanup needed on the answer side — empty values already do not enter the materials in formatCard.
    let gateClosed = false;
    (card.steps || []).forEach(step => {
      if(gateClosed) return;
      const v = st.s[step.k];
      h += planStep(card.id, step, v);   // The gate step itself renders normally (including noHint); only the steps after it are collapsed.
      if(step.type === 'yesno' && v === '没有') gateClosed = true;
    });
    if(gateClosed){
      h += '<div class="mat-nohint">上一步选了「没有」，这张卡后面的问题先收起了——没有这段经历就不用编；点回「有」会恢复。</div>';
    }
    h += '<div class="mat-qfoot"><button class="mat-mini" data-skip-card="' + escapeHtml(card.id) + '">跳过此卡</button></div>';
    h += '</div></div>';
    return h;
  }
  /* design/89: monologue card rendering — anchored real-question display + large monologue box + collapsible follow-ups (all followups optional).
     The monologue reuses the existing storage pipeline via data-step-card/data-step-k="mono" (s.mono); skip/restore logic unchanged. */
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
    // On 10/2 she approved removing two pieces of UI: ① the anchored real-question block (writing out the current-season question text + the youShouldSay key points as a whole block)
    // ② the "this card covers N current-season questions" collapsible area. She said "just ask a simple question and give a text box".
    // The anchor array itself is untouched — formatCard still needs it to feed real questions to the AI when generating materials, and the speaking page's coverage matrix works as before.
    // Large monologue box (s.mono)
    // 🚨 At 10/4 13:43 she reported "it asks me to fill in another box, I don't know what that means" → change the placeholder to
    // a "talk it through in Chinese like chatting" tone, making clear "just talk in Chinese, treat it as chatting".
    const monoVal = st.s.mono || '';
    h += '<textarea class="mat-mono-ta" data-step-card="' + escapeHtml(card.id) + '" data-step-k="mono" rows="5" placeholder="就像跟朋友聊天一样，用中文把上面这道题讲一遍：比如：什么时候、和谁、去了哪里、发生了什么……">' + escapeHtml(monoVal) + '</textarea>'
      + '<div class="mat-char" data-monochar="' + escapeHtml(card.id) + '">' + monoCounterTip(monoVal) + '</div>';
    // Collapsible follow-ups (all followups optional, rendering reuses planStep; choice "other" self-fill uses the existing pipeline)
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

  /* Whether this card has been filled (counts as filled if any question has an answer / the monologue / a follow-up is non-empty) ——
     used only for the card header's visual state, not entering any data. */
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
      // "other" selected → self-fill input box (multi: text merged into the array; radio: text is the value)
      const otherPicked = arr.indexOf('其他') >= 0 || val === '其他';
      const otherText = (typeof val === 'string' && val && val !== '其他' && step.options.indexOf(val) < 0) ? val : (arr.filter(x => step.options.indexOf(x) < 0)[0] || '');
      if(otherPicked || otherText){
        h += '<input type="text" data-step-card="' + escapeHtml(cid) + '" data-step-k="' + escapeHtml(step.k) + '" value="' + escapeHtml(otherText || '') + '" placeholder="具体说说（其他）…">';
      }
    } else {
      // text (default): single-line input + example ph
      h += '<input type="text" data-step-card="' + escapeHtml(cid) + '" data-step-k="' + escapeHtml(step.k) + '" value="' + escapeHtml(val || '') + '"' + (step.ph ? ' placeholder="' + escapeHtml(step.ph) + '"' : '') + '>';
    }
    h += '</div>';
    return h;
  }
  /* Card answer → plain text (fed to SYS_MAT). Format: label with the question mark stripped: value; multiple choices joined with the Chinese enumeration comma; skip empty steps (design/86 §6.2).
     design/89: a mono card's raw = [anchored real question] + the full monologue + the answered follow-ups. */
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

  /* Move all filled answers (monologue + follow-ups) of the cards in store.plan wholesale into answers._legacy.
     Extracted into a standalone function at 14:45: two call sites —— ① on render, finding the plan is from the old algo (preserve the answers first, then discard the plan)
     ② after a successful re-generation. **Silently discarding user-filled content is strictly forbidden** is a hard constraint of this project. */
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

  /* ---- design/86 change one: dynamic questionnaire planning genQuestionPlan ----
     AI takes the full list of the current-season P2 question bank → clusters → 10~14 funnel-style question cards.
     🚨 At 10/4 13:43 she reported a P0: "the generated questions are related to the material library I built myself last season, completely unrelated to the question bank".
        Root cause = this function previously, on isReplan, spliced the old cards' filled answers into the prompt wholesale and required the AI to follow them,
        and the AI got dragged along by the old materials. **Old-answer prefill has now been removed entirely — new cards always start from scratch.**
        Old-card answers are not lost: they all flow into answers._legacy (see "full archive of old-card answers" below), with a permanent entry on the page to view and copy. */
  async function genQuestionPlan(isReplan){
    const bank = getBankP2List();
    const isFallback = !bank;
    const listStr = bank
      ? bank.map(b => b.title + (b.req ? '（要点：' + b.req + '）' : '')).join('\n')
      : CANON.join('、');
    let sys = SYS_PLAN;
    /* 10/4 13:43 P0 fix: old answers no longer enter the prompt (the isReplan parameter is kept only for logging / future use,
       strictly forbidden to splice store.answers content into the sys again — that would make the AI generate questions following the old materials). */
    void isReplan;
    const user = '人设：' + (ans('A') || '（未提供）') + '\n\n【当季 P2 题库清单】\n' + listStr;
    const content = await callRelay('material_plan', [ { role:'system', content:sys }, { role:'user', content:user } ], 0.5, { max_tokens: 8192 });
    const j = aiJson(content);
    if(!j || !Array.isArray(j.cards) || !j.cards.length) throw new Error('问卷规划 JSON 解析失败');
    const bankTitles = bank ? bank.map(b => b.title) : null;
    const cards = cleanPlanCards(j.cards, bankTitles, isFallback, bank);
    if(!cards.length) throw new Error('AI 没有返回可用的问题卡');

    // 4.6 old-data compatibility: string answers from the static QUESTIONS era (B1~B5/C1~C4 etc.) moved wholesale into _legacy for the archive (persona A kept)
    store.answers = store.answers || {};
    Object.keys(store.answers).forEach(k => {
      if(['A','extraMore','cards','customEn','_legacy'].indexOf(k) >= 0) return;
      if(typeof store.answers[k] === 'string'){
        store.answers._legacy = store.answers._legacy || {};
        if(store.answers._legacy[k] == null || store.answers._legacy[k] === '') store.answers._legacy[k] = store.answers[k];
        delete store.answers[k];
      }
    });

    /* 🚨 10/4 13:43: old-card answers archived **in full** (originally only the ones "not adopted by prefill" were kept; now that prefill is deleted,
       every old answer counts as "not adopted" → move them wholesale into _legacy, not a single one lost).
       New cards start from scratch, but the user can still flip through what was filled before on the page. */
    harvestLegacyFromStalePlan(store.plan);
    // After the old-card answers are moved away, clear cards (new cards are filled from scratch), but they are archived in _legacy, so nothing is lost
    store.answers.cards = {};

    // If the new card has a prefill field (the AI may still return it) accept it too, but under the normal path it won't appear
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
  /* Sanitize the cards returned by the AI (4.3.4, the frontend must do this, do not trust the AI's self-discipline).
     design/89: dual-type compatibility for mono cards (type:'mono', anchor real-question + collapsible follow-ups) and old steps cards;
     after the anchor topic is corrected via matchBankTitle, promptEn/req are always backfilled with real values from the question bank (AI-side fields are only a fallback). */
  /* 🚨 10/4 13:43 P0 fallback: the card title output by the AI must be "an interrogative that can be answered directly",
     not a topic label like "the experience of learning languages together with my desk-mate boyfriend" (her words: "what it asks isn't a question at all, it's a one-sentence statement").
     This function only does a display-layer fallback — rewriting statements into interrogatives; ones that are already interrogatives are returned as-is. */
  function ensureQuestionTitle(t){
    let s = String(t || '').trim();
    if(!s) return s;
    // 🚨 Only strip **trailing** punctuation: question marks inside the sentence must be kept
    // (counter-example: "Is there a desk-mate you're especially close with? What happened later?" → that middle ? must not be eaten)
    const clean = s.replace(/[。！!?]+$/g, '').trim();
    // Already an interrogative: ends with a question mark, or carries a conversational interrogative particle like ma/ne/ba
    const hasQMark = /[？?]/.test(clean);
    const hasQParticle = /(吗|呢|吧)[？?]?$/.test(clean);
    // Starts with an interrogative word but **has no question mark** (e.g. "why do you think you're suited for this major") — these must get a question mark added,
    // otherwise the learner still can't tell it's a question directed at them (confirmed by the 10/4 unit test).
    const startsInterrogative = /^(你|您|有没有|是不是|为什么|怎么|什么|哪|谁|多少|能不能|要不要|会不会|哪个|哪些|什么时候)/.test(clean);
    if(hasQMark || hasQParticle) return clean;
    if(startsInterrogative) return clean + '？';
    // Statement → rewrite per the ending features
    if(/(的经历|的一段|的人|的事|那次|那次经历)$/.test(clean)){
      const stem = clean.replace(/(的经历|的一段|的人|的事)$/, '');
      // "The experience of A" → "About A, what do you still remember?" type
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
    // Fallback: add a neutral follow-up question at the end
    return clean + '——具体是什么时候、和谁一起发生的？';
  }
  function cleanPlanCards(rawCards, bankTitles, isFallback, bankFull){
    const out = [];
    (Array.isArray(rawCards) ? rawCards : []).forEach((c, i) => {
      const isMono = !!(c && c.type === 'mono');
      if(!c || !c.title) return;
      if(!isMono && (!Array.isArray(c.steps) || !c.steps.length)) return;   // Old steps cards still require steps to be non-empty
      const card = {
        id: String(c.id || ('q' + Date.now().toString(36) + i)),
        title: String(c.title),
        reason: String(c.reason || ''),
        topics: []
      };
      /* 🚨 At 10/4 13:43 she reported "what it asks isn't a question at all, it's a one-sentence statement" — the AI may still ignore the prompt and output a topic label.
         Add one frontend fallback layer: rewrite statements of the "the experience of ... / a person who ... / a ... / a time when ..." type into interrogatives.
         Ones that can't be rewritten (already interrogatives) are kept as-is. **Pure display-layer fallback, does not affect the AI-side truth.** */
      card.title = ensureQuestionTitle(card.title);
      if(isMono){
        card.type = 'mono';
        card.anchor = [];
        card.followups = [];
      } else {
        card.steps = [];
      }
      // topics correction: map onto the real question names of the current-season question bank (the fallback mode skips correction and keeps the CANON name as-is); dedupe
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
        // anchor: 1~2 real questions, topic corrected; promptEn/req backfilled from question-bank truth (what the AI gives is only a fallback)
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
        // anchor all unanchored and not in fallback mode → discard the card (anchoring is the precondition for a mono card)
        if(!card.anchor.length && !isFallback) return;
        // followups: at most 3; yesno forbidden; forced optional; choice degraded; "other" as the last item
        (Array.isArray(c.followups) ? c.followups : []).slice(0, 3).forEach(st => {
          if(!st || !st.k || !st.label) return;
          if(st.type === 'yesno') return;
          let type = ['choice','text'].indexOf(st.type) >= 0 ? st.type : 'text';
          const step = { k: String(st.k), type: type, label: String(st.label), optional: true };
          if(step.type === 'text' && st.ph) step.ph = String(st.ph);
          if(step.type === 'choice'){
            let opts = Array.isArray(st.options) ? st.options.map(x => String(x || '').trim()).filter(Boolean) : [];
            if(opts.length < 2){ step.type = 'text'; }   // choice with no options / <2 → degrade to text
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
        // steps: at most 6; type whitelist; choice degraded; "other" as the last item; yesno gets noHint added
        (c.steps || []).slice(0, 6).forEach(st => {
          if(!st || !st.k || !st.label) return;
          let type = ['yesno','choice','text'].indexOf(st.type) >= 0 ? st.type : 'text';
          const step = { k: String(st.k), type: type, label: String(st.label) };
          if(step.type === 'text' && st.ph) step.ph = String(st.ph);
          if(st.optional) step.optional = true;
          if(step.type === 'choice'){
            let opts = Array.isArray(st.options) ? st.options.map(x => String(x || '').trim()).filter(Boolean) : [];
            if(opts.length < 2){ step.type = 'text'; }   // choice with no options / <2 → degrade to text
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
  /* Planning entry (including loading / failure fallback 4.7) */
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
      /* Quota / membership / login reasons are not "question-generation algorithm failure", so do not casually switch to free-entry mode ——
         otherwise the user was just blocked and is then guided to generate, and the next step will only hit the wall again. */
      if(e && (e.code === 'quota_limit' || e.code === 'vip_required' || e.code === 'AUTH_REQUIRED' || e.code === 'user_limit')){
        planError = relayErrMsg(e);
        toast(planError);
        return;
      }
      /* 🚨 14:45 the **real culprit** behind "clicked regenerate and still got old cards" in her 14:45 screenshot is here:
         the original check was only whether `store.plan` had cards → an old-algorithm plan (stale) also counts as "has" → goes into the else branch
         "keep the old questions, you can retry" → **the old cards stay on the page untouched**, and what she saw was "the prompt didn't work".
         Fix: a stale plan does not count as a usable old plan (same yardstick as the render layer's algoStale),
             on failure go straight into free-entry mode, **never leave old cards on the "personalized experience questions" slot masquerading as new questions**. */
      const planAlgoNow = store.plan ? (store.plan.algo || 1) : 0;
      const hasUsablePlan = !!(store.plan && Array.isArray(store.plan.cards) && store.plan.cards.length)
                            && planAlgoNow === PLAN_ALGO;
      if(!hasUsablePlan){
        planError = relayErrMsg(e) + '。已切换为自由填写模式，直接写经历也能生成';
        freeMode = true;
        // Old answers go into the archive first, don't lose them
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

  /* ---------- Generate ---------- */
  async function generate(){
    editing = -1;   // Regeneration replaces the whole material set, resets the edit state, to avoid old indices pointing at the wrong cards after the shift (f class: cross-operation state isolation)
    // Collect experience (design/86 §6: persona A + dynamic cards + ready-made English materials + free-form experience)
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
        if(raw.length < 40) shortTitles.push(c.title || c.id);   // Short cards enter the soft threshold
      });
    }
    (store.answers.customEn || []).forEach((x, i) => {
      const t = String(x.text || '').trim();
      if(!t) return;
      hasCustom = true;
      // Segments with a Chinese-character share of <5% are automatically tagged "preserve as-is" by tryBatch (rule 5.2); no extra marker needed
      experiences.push({ id: 'CE' + i, title: '现成英文素材（原样保留）', raw: t });
    });
    (store.answers.extraMore || []).forEach(x => {
      if((x.text || '').trim()){ hasExtra = true; experiences.push({ id: x.id, title: '补充经历', raw: x.text.trim() }); }
    });
    // Validation
    if(!personaText){ toast('先填上面第一张「人设卡」再生成'); return; }
    if(!answeredCards && !hasCustom && !hasExtra){ toast('至少回答一个问题、添加一段经历，或粘贴一段英文素材，再生成。'); return; }

    // P2: soft material-QC gate — concatenated dynamic cards shorter than 40 characters that are not skipped are first prompted to add content (not a hard block; can be allowed through via "Generate directly")
    if(shortTitles.length && !shortWarned){
      shortWarned = true;
      showShortWarning(shortTitles);
      return;
    }

    setLoading('正在把你的故事整合成万能素材…');
    if(window.AiTask) window.AiTask.start('material');
    try{
      // 1) Persona: on failure keep the old persona (use a placeholder only if there is none); persona failure does not block the whole batch
      let persona = null;
      try{ persona = await genPersona(personaText); }
      catch(e){ persona = (store.persona && !store.persona._fallback) ? store.persona : fallbackPersona(personaText); }
      // 2) Whole-batch generation (finalized 9/19: never persist on failure — the old "template fallback" would save the questionnaire's raw wording into the library as a material card; that has been removed)
      const result = await genMaterialsBatch(experiences, personaText);
      if(!result.stories || !result.stories.length) throw new Error('AI 没有返回任何故事');

      // Regenerate = replace the entire library: keep no old materials (the user's questionnaire answers are all still there, so regenerating restores an equivalent story)
      store.persona = persona; store.materials = result.stories;
      store.bankVersion = DATA.speakingVersion;   // P2: record the question-bank version at generation time
      store.bankSeason = bankSeasonNow();        // 10/6: also record the season; season-change prompts look only at this (see isSeasonStale)
      // Give each material card a stable id (AI may not return one), for deletion tombstones and cross-device deduplication
      store.materials.forEach(m => { if(m && m.id == null) m.id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2,7); });
      // When a Chinese word slips into an English story, automatically rewrite it as pure English (self-healing; only makes an extra call when Chinese is detected)
      setLoading('正在检查英文稿…');
      try{ await fixStoryEnglish(); }catch(_){ /* Self-healing failure does not block the batch */ }
      store.materialsEpoch = Date.now();   // Generation batch stamp: cloud merge uses this to replace all old materials wholesale, avoiding residual old cards being merged back in via union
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

  /* P2: soft QC-gate prompt — list the short experience cards and provide a "Generate directly" allow-through button */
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

  /* Single attempt: call material once and only parse JSON (normalize is deferred until after merging, so id indices stay contiguous) */
  async function tryBatch(subset, personaText, batchLabel, isImport){
    const expText = subset.map(e => {
      const raw = String(e.raw || '');
      const zhCount = (raw.match(/[\u4e00-\u9fff]/g) || []).length;
      const isEn = raw.length > 0 && (zhCount / raw.length) < 0.05;
      return '【' + e.title + '】' + (isEn ? '[原样保护·禁止改写]\n' : '\n') + raw;
    }).join('\n\n');
    // When splitting batches, explicitly tell the AI "integrate only this batch"; otherwise it answers against the full set and the two batches conflict
    const headNote = batchLabel ? '（这是考生全部经历的第 ' + batchLabel + ' 批，只整合本批经历，stories 与 coverage 照常输出）\n\n' : '';
    const listNote = batchLabel ? '本批经历：\n' : '全部经历（含追问补充）：\n';
    /* 10/4 15:30 import path: these are materials she already has, not experiences produced by filling out the questionnaire.
       Different framing plus three rules: ① Treat the person referred to in the materials as the candidate herself (what she pasted may be a model essay or someone else's sentences)
       ② **Never fabricate facts that are not in the materials** — only reorganize / merge / add transitions ③ Keep pure English as-is per 5.2 */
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
  /* design/86 §7.2: batch splitting only merges stories and coverageRate (the uncovered/followups chain has been removed) */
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
  /* Failure reason → a single sentence she can understand.
     🔴 AI-MAT-RELAY-ERR-1 (10-29 A2): the real culprit for her 18:3x case is here — she pasted 7957 characters / 42 paragraphs,
     the server failed to handle it (504/429 and the like), but the page first rewrote the reason as "format error, please enter fewer experiences",
     and then popped 4 toasts in a row. The real cause was swallowed, so she would think her materials were broken and delete them.
     🔴 AI-ERR-RELAY-1 (11-01 A1): **this table has been moved to aiErrMsg() in the shared layer js/common-ai.js**,
        the whole site (words / corpus / writing / materials) uses that one copy; don't keep a second one here — editing each place halfway
        is exactly why this rework happened (the old table only recognized 6 codes, and daily_limit / ip_limit /
        relay_not_configured / upstream_429 / upstream_timeout all fell through to the raw error string).
        This function remains as a thin wrapper only to add one **materials-page-only** way out: at the membership gate, tell her that
        "Add directly" in the lower left saves the text without spending any quota. */
  function relayErrMsg(e){
    const base = (typeof aiErrMsg === 'function') ? aiErrMsg(e) : 'AI 这次没返回成功，过一分钟可重试';
    if(e && e.code === 'vip_required') return base + '；不想开会员也可以点左边「直接加上去」，把文字原样存成素材';
    return base;
  }

  /* Truncation self-healing (9/21): when output is cut off by max_tokens, JSON parsing is bound to fail. At that point, retry by splitting batches in half by number of experiences,
     at most two levels — the normal path makes the same number of requests as before (1); splitting is only an exceptional fallback.

     🔴 AI-MAT-RELAY-ERR-1 (10-29 A2, she reported "Add materials → AI smart generate → AI temporarily unavailable"):
     this batch-splitting logic originally **did not distinguish error types** — catch always did `throw new Error(FAIL_MSG)`, so
     ① server 504/502/429 interruptions, 403 membership gate, 25-second timeouts were all rewritten as "format error, please enter fewer experiences",
        making her think her 7957 characters were broken and delete the material she had just written (the real culprit was never on her side);
     ② splitting only makes sense for "output truncated"; for server failures splitting still fails, just adding 2 pointless requests
        (measured: 42 paragraphs all the way through = 3 requests / 4933ms), and under 429 rate limiting it kept **hitting harder the more it was limited**;
     ③ every callRelay failure popped its own "AI service temporarily unavailable" toast, so 3 splits meant 3 toasts,
        plus that last fake diagnosis — 4 toasts in her face.
     Fix: only "JSON parse failure" (= output truncated by max_tokens, the only case worth splitting) triggers batch-split retry;
     coded relay/network/quota errors are rethrown as-is and the caller reports the real reason (see relayErrMsg).
     ⚠️ The check uses `!e.code`: a truncation in tryBatch throws a bare `new Error('material JSON parse failed')` (no code),
        whereas callRelay errors always carry a code (AI_TIMEOUT / upstream_timeout / rate_limit / vip_required…). */
  async function genMaterialsBatch(exps, personaText, isImport){
    const FAIL_MSG = '素材生成失败（返回内容被截断或格式错误），请少填几条经历后重试';
    async function attempt(subset, depth, label){
      try{
        return collectBatch(await tryBatch(subset, personaText, label, isImport));
      }catch(e){
        // Non-"output truncated" errors: server failure / network interruption / quota and membership gate — splitting can't save them, rethrow as-is
        if(e && e.code) throw e;
        // A full failure needs >3 items to be worth splitting (≤3 items doesn't save many tokens); go at most down to a second level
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
      delete m._goldenDropped;      // Temporary fields are never persisted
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
    // Topic-name correction (same standard as deep digging): map the topic returned by AI back to the real question-bank title; discard anything that doesn't match and dedupe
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
    // design/68 new rule: a golden sentence must be a clause of storyEn (matchable verbatim in the body); orphan golden sentences are discarded
    const goldenHit = goldenRaw.filter(g => {
      const key = g.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
      return key.length >= 8 && storyLower.includes(key.slice(0, 40));
    });
    const golden = goldenHit.slice(0, 3);
    // Orphan golden sentences are no longer silently dropped: count them and report back, and generate() mentions them in the success toast (temporary field, stripped before persistence)
    const goldenDropped = goldenRaw.length - goldenHit.length;
    return {
      _goldenDropped: goldenDropped,
      id: s.id || ('m' + Date.now() + '_' + i),
      title: s.title || ('故事' + (i + 1)),
      storyEn: s.storyEn || '',
      // design/86 skeleton layer: validate AI-extracted sentences (≥4 sentences → take first 7); fall back to extraction if too few, so every card is non-empty
      spineEn: computeSpine(s.storyEn, s.spineEn),
      goldenEn: golden,
      logicZh: s.logicZh || '',
      coverage: covFixed,
      confidence: s.confidence || 'high',
      pinned: false
    };
  }
  /* design/86 5.2/5.4: skeleton-sentence calculation — AI-extracted sentences must be exact sentences from storyEn (the whole sentence is contained after normalization),
     dedupe and order by appearance in the body; if ≥4 matches take the first 7; if <4, fall back automatically (first sentence + sentences containing subordinate/conjunctive adverbs
     up to 4 sentences + last sentence; if still short, fill in body order to 4~7 sentences). After an edit is saved, pass aiSpine=null to re-extract everything. */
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

  /* === Coverage deep-dig: re-evaluate every material card against the full current-season question bank by default (can chain, prefer over-inclusion, corrected topic names persisted) ===
     Entry point for the "one-click remap topic families" banner on the result page; silent=true is for internal program calls. */
  async function deepDigCoverage(silent){
    if(window.AiTask) window.AiTask.start('remap');
    try{
      const bank = getBankP2List();
      const mats = (store.materials || []).filter(m => m && (m.coverage || []).length);
      if(!bank || !mats.length){
        // 9/23 she reported: when there is no card with coverage, this returns directly, so the version number never aligns → the season-change banner never disappears.
        // When there is no mapping left to expire, the banner is meaningless: align the version number directly so it disappears (except when bank can't be fetched — that's a data anomaly, keep the banner).
        if(bank && !mats.length && store.bankVersion !== DATA.speakingVersion){ store.bankVersion = DATA.speakingVersion; store.bankSeason = bankSeasonNow(); saveStore(); }
        return { applied: 0, failed: [] };
      }
      const newList = bank.map(b => b.title + (b.req ? '（要点：' + b.req + '）' : '')).join('\n');
      const bankTitles = bank.map(b => b.title);
      // Call per card (a single card's output is far smaller than the full set, avoiding truncation that would fail the whole run),
      // Each card is fully re-evaluated against the new bank; AI-returned topic names are corrected to real bank titles before being saved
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
        // Topic-name correction + dedupe: map AI-returned titles to real question-bank titles first; discard anything unmatched (prevents near variants from never matching the matrix)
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
        // 9/23 she reported: per-card render would reset the "⏳ Remapping…" button text to its original, looking like the click did nothing.
        // Changed to update only the button progress text, no full-page re-render; after everything finishes (in the handler), render once more.
        if(!silent) remapProgress(applied, mats.length);
      }
      // 9/23 honest rule: if any card failed, do not align the version number (keep the season-change banner; the mapping really isn't complete, so retry is available);
      // The old code aligned the version number even when everything failed → banner disappeared but the mapping was still old (fake success, violating "AI failures are never persisted").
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

  /* Topic-name correction: map the topic returned by AI to the real question-bank title.
     Exact character-for-character match first; then containment match after stripping spaces/punctuation (length difference ≤3); finally edit distance ≤1 as fallback
     (AI often inserts or drops one character in near-identical titles, e.g. writing "xiang banbu de huanbao falv" for "xiangyao banbu de huanbao falv" (dropping the "yao")).
     If nothing matches, return null (discard). */  function matchBankTitle(raw, titles){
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
  /* Edit distance ≤1 (enough for short titles): when length difference ≤1, allow one insertion/deletion/substitution */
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

  /* storyEn Chinese-contamination self-healing: when a Chinese word from a questionnaire answer (e.g. "kaoyan", meaning the postgraduate entrance exam) is carried verbatim into the English story by AI,
     automatically ask AI to rewrite it as pure English (done inside the generation flow, no button and no popup). */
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

  /* Splitting the Chinese logic chain: AI returns one long string (separated by · / ; / line breaks); cut it into a numbered list.
     If it can't be split into 2 or more lines, return the whole thing as-is — don't force a split and break a sentence in half. */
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

  /* ---------- result page ---------- */
  /* MAT-BULK-EDIT-1: bulk deletion tracks selection by id; old data may have no id (historically ids were only backfilled once at "generate" time,
     cards added directly may not have one) → backfill before entering bulk mode. On id collision, append a suffix; never overwrite an existing id. */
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
  /* Season-change remap runtime state (module-level): during remapping the page may re-render due to soft navigation / tab switching,
     so keep progress in a variable rather than in button text; render restores "⏳ Remapping…" from the variable. */
  var remapBusy = false, remapDone = 0, remapTotal = 0;
  function remapProgress(done, total){
    remapDone = done; remapTotal = total;
    const btn = document.getElementById('matRemapBtn');
    if(btn){ btn.disabled = true; btn.textContent = '⏳ 重新映射中… ' + done + '/' + total; }
  }
  function renderResults(root){
    let h = '';
    // Season-change banner: materials were generated under an old question-bank version, so topic-family mapping may be stale → one-click remap (reuses existing .mat-shortwarn styles)
    if((store.materials || []).length && isSeasonStale(store)){
      const busyBtn = remapBusy
        ? '<button class="btn btn-primary" id="matRemapBtn" disabled>⏳ 重新映射中… ' + remapDone + '/' + remapTotal + '</button>'
        : '<button class="btn btn-primary" id="matRemapBtn">一键重新映射题族</button>';
      h += '<div class="mat-shortwarn" id="matBankWarn"><b>口语题库已换季</b>：这些素材是在旧版题库下生成的，每张卡「能串哪些题」的对照可能过时。'
        + '点下面的按钮，AI 会按当季题库把各卡重新串一遍（每张卡几秒、共约 1 分钟，完成后横幅自动消失；需要已配置 AI Key）。'
        + '<div class="mat-shortwarn-actions">' + busyBtn + '</div></div>';
    }
    // The coverage matrix / deep dig / missing-topic follow-up flow has all been removed (user decision: go straight from materials to the speaking page to practice,
    // chaining topics happens on demand while practicing). coverage data is still produced per card at generation time, for chaining hints on the speaking page.
    // Persona card
    /* 10-23 T-017c: large persona gradient block → a single horizontal person strip (≤72px).
       "Edit persona" on the right does only one thing: switch back to the questionnaire state — the persona input is in step 1, all answers are in
       store.persona / answers, so going back lets her edit directly; no separate editor needed. */
    if(store.persona){
      const p = store.persona;
      const tags = [].concat((p.values || []).map(v => '<span class="pp-tag">' + escapeHtml(v) + '</span>'), (p.traits || []).map(t => '<span class="pp-tag">' + escapeHtml(t) + '</span>'));
      h += '<div class="mat-persona mat-card"><h3>人设</h3>'
        + '<div class="pp-line">' + (p.city ? escapeHtml(p.city) + ' · ' : '') + escapeHtml(p.identity || '（未提取）') + '</div>'
        + (tags.length ? '<div class="pp-tags">' + tags.join('') + '</div>' : '<div class="pp-tags"></div>')
        + '<button class="pp-edit" id="matEditPersona">改人设</button>'
        + '</div>';
    }
    // Story cards (T-017c: two-column grid; card header = 3px brand bar + label row + title)
    /* MAT-BULK-EDIT-1 (she said: "I just added too many at once and can't finish deleting them"):
       put a "Bulk manage" entry on the right of the materials section title row; in bulk mode that row becomes "Select all / Deselect" +
       "Delete selected (N)", with a second confirmation for deletion (following this page's existing armed pattern, not a native confirm). */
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
      // Card header label row: ★ most familiar (pinned) + can chain N current-season questions (coverage is ready-made data, not recomputed)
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
        // design/68 golden-sentence embedding: new-rule card goldenEn ⊆ storyEn → bold by sentence in the body, no separate golden-sentence box;
        // Old-data cards (goldenEn and body are mutually exclusive) keep the old style; old cards are unaffected.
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
        // design/86 skeleton layer: show the minimal skeleton before the body (5~7 original sentences, the smallest set worth memorizing)
        const spine86 = Array.isArray(m.spineEn) ? m.spineEn.filter(x => String(x || '').trim()) : [];
        if(story68 && spine86.length){
          h += '<div class="mat-sub">最小骨架 · 先背这些（' + spine86.length + ' 句）</div><div class="mat-spine">'
            + spine86.map((s, si) => '<div class="mat-spine-line"><span class="mat-spine-n">' + (si + 1) + '</span><span>' + escapeHtml(s) + '</span></div>').join('')
            + '</div>';
        }
        h += (story68 ? '<div class="mat-sub">完整故事 · 展开润色</div><div class="mat-story-en">' + storyHtml68 + '</div>' : '')
          + (!inline68 && golden68.length ? '<div class="mat-sub">万能句（任何题都能套，优先背）</div><div class="mat-story-en">' + golden68.map(g => '<b>' + escapeHtml(String(g)) + '</b>').join('<br>') + '</div>' : '')
          + (m.logicZh ? '<div class="mat-sub">中文逻辑链</div><div class="mat-logic">' + logicList68(m.logicZh) + '</div>' : '')
          // T-017c layout: left "Expand full story · Delete", right "Change".
          // ⚠️ data-pin / data-regen-all / data-del / data-edit all stay in place — only their arrangement changed.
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
    // v7.2 detail-fragment library: details she adds while chaining topics or that AI fills in automatically accumulate here, and are reused automatically for any later topic chain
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
    // Action
    /* 15:45 she approved: add a third button "+ Add material" at the bottom of the result page. It opens a modal containing:
       ① a large text box to paste her own text ② two choices — "Add directly" (her text becomes one material card verbatim)
       ③ "AI smart-generate material" (turn the just-pasted text into a story card + compute which questions it can chain).
       Her words: "I'll write some material myself, then click AI to automatically organize it into a few all-purpose materials and apply them for me" +
       "add some of my own text material, either add it directly or AI-smart-generate it, either is fine". */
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
    // v7.2 delete a single detail fragment
    root.querySelectorAll('[data-delbit]').forEach(b => {
      b.onclick = () => {
        const id = b.dataset.delbit;
        store.detailBits = (store.detailBits || []).filter(x => (x.id || '') !== id);
        saveStore();
        render();
        toast('已删除该细节碎片');
      };
    });

    // Season-change remap: deepDigCoverage persists per card internally and updates store.bankVersion; when done, re-render makes the banner disappear naturally.
    // remapBusy prevents duplicate clicks / repeat triggers after soft-nav re-render; progress uses remapProgress (no full-page re-render).
    const remapBtn = $('#matRemapBtn');
    if(remapBtn) remapBtn.onclick = async () => {
      if(remapBusy) return;
      remapBusy = true;
      try{
        remapProgress(0, (store.materials || []).filter(m => m && (m.coverage || []).length).length);
        await deepDigCoverage(false);
      } finally{ remapBusy = false; render(); }
    };

    /* ---------- MAT-BULK-EDIT-1 bulk delete ---------- */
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
      if(!bulkArmed){ bulkArmed = true; render(); return; }   // First click = arm, second click actually deletes
      // Tombstone: bulk delete must write it too, otherwise a cloud/other-copy remnant will merge the card back in (same rule as single-card deletion)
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
    // Selection: click the card header or the checkbox; in bulk mode the header no longer expands/collapses (avoids accidentally expanding all cards)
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
      // Bulk mode: clicking the card header = select/deselect (she added too many cards at once, so the whole block must be clickable, not just that tiny checkbox)
      root.querySelectorAll('[data-toggle]').forEach(el => {
        el.onclick = () => {
          const card = el.closest('.mat-mat');
          const ck = card && card.querySelector('[data-ck]');
          if(ck) ck.click();
        };
      });
    }
    // T-017c: "Expand full story" works the same as clicking the card header (only toggles a class, no re-render, so content being edited doesn't flicker)
    root.querySelectorAll('[data-expand]').forEach(b => {
      b.onclick = () => { const card = b.closest('.mat-mat'); if(card) card.classList.toggle('open'); };
    });
    // T-017c: "Edit persona" = return to questionnaire state (persona input is in step 1, answers are all in store, so edit directly on return)
    const ppEdit = $('#matEditPersona');
    if(ppEdit) ppEdit.onclick = () => { mode = 'q'; shortWarned = false; render(); };
    root.querySelectorAll('[data-regen-all]').forEach(b => {
      b.onclick = () => { generate(); };
    });
    // "Pin as most familiar": mark + pin to top — the speaking page's aiStoryLink pulls material in this order (topmost = most familiar)
    root.querySelectorAll('[data-pin]').forEach(b => {
      b.onclick = () => {
        const i = +b.dataset.pin;
        const m = store.materials[i];
        if(!m) return;
        m.pinned = !m.pinned;
        if(m.pinned){
          // Move pinned cards to the front (keep relative order); array order is material priority
          store.materials = store.materials.filter(x => x && x.pinned).concat(store.materials.filter(x => !x || !x.pinned));
        }
        saveStore();
        if(DATA.settings.autoSync && DATA.settings.syncCode && typeof cloudUpload === 'function') cloudUpload(true);
        render();
        toast(m.pinned ? '已置顶为最熟素材（AI 串题时优先使用）' : '已取消置顶');
      };
    });
    // Delete card: two-step armed confirmation (design/86 §7.1, following words.js pattern) — a native confirm dialog feels bad and interrupts soft navigation
    root.querySelectorAll('[data-del]').forEach(b => {
      b.onclick = () => {
        if(b.dataset.armed === '1'){
          const i = +b.dataset.del;
          const m = store.materials[i];
          // Write a deletion tombstone: even if the cloud/another copy still has the card, merge filters it out by id, avoiding "deleted but came back"
          if(m && m.id != null){ store.deletedIds = store.deletedIds || []; if(!store.deletedIds.includes(m.id)) store.deletedIds.push(m.id); }
          store.materials.splice(i, 1);
          saveStore();
          // Upload to cloud immediately after deletion so the tombstone propagates with sync and the old card can't merge back from the cloud
          if(DATA.settings.autoSync && DATA.settings.syncCode && typeof cloudUpload === 'function') cloudUpload(true);
          render();
          return;
        }
        b.dataset.armed = '1';
        b.textContent = '确认删除？';
        b.classList.add('armed-danger');
        setTimeout(() => {
          if(!b.isConnected) return;   // Timer callback null-guard: if the page re-rendered or was left during the wait, skip restoration
          delete b.dataset.armed;
          b.textContent = '删除';
          b.classList.remove('armed-danger');
        }, 3000);
      };
    });
    // "Change": enter edit mode
    root.querySelectorAll('[data-edit]').forEach(b => {
      b.onclick = () => { editing = +b.dataset.edit; render(); };
    });
    // "Cancel": discard changes and exit edit mode
    root.querySelectorAll('[data-cancel]').forEach(b => {
      b.onclick = () => { editing = -1; render(); };
    });
    // "Save": overwrite the original material directly with the edited content (no new card, no keeping old content)
    root.querySelectorAll('[data-save]').forEach(b => {
      b.onclick = () => {
        const i = +b.dataset.save;
        const m = store.materials[i];
        if(!m) return;
        const card = b.closest('.mat-mat');
        const titleEl = card.querySelector('[data-edit-title]');
        const storyEl = card.querySelector('[data-edit-story]');
        const logicEl = card.querySelector('[data-edit-logic]');
        // Overwrite the original material in place: id unchanged, only content updated; old content is not kept
        m.title = (titleEl ? titleEl.value.trim() : '') || m.title || '未命名';
        m.storyEn = storyEl ? storyEl.value : (m.storyEn || '');
        m.logicZh = logicEl ? logicEl.value : (m.logicZh || '');
        // design/86 5.3: body rewritten → skeleton automatically re-extracted from the new body (old spineEn is not trusted)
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
     10/4 15:45 she approved: third button "+ Add material" at the bottom of the material-card result page
     — scenario: she had written some material herself and wanted to add it to this library.
     — two ways to add (her words: "directly add it or AI-smart-generate it, either is fine"):
        ① Add directly: her text becomes **one material card verbatim**, not a single character changed (no AI call, no quota spent)
        ② AI smart-generate: the pasted text is handed to AI to be organized into a memorable English story + coverage is computed
     — difference from the "Import & organize" entry: that one is **whole-library replacement** (she wanted her own material as the single source of truth),
        this one is **append** (existing materials are kept, her newly written ones are added). Both share tryBatch's import rules.
     ⚠️ store.materials is an array, so append does not overwrite; no plan written / no questionnaire answered / no persona filled. */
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

  /* ① Add directly: make a material card verbatim. **Zero AI calls, zero quota, zero waiting.**
     🔴 10/4 15:50 fix: **judge Chinese vs English paragraph by paragraph**, not the whole block at once — she may paste mixed Chinese and English,
     judging the whole block would shove her pure-English paragraph into the "Chinese logic chain" field (storyEn empty, nothing to memorize). */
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
        // Pure English → storyEn (can memorize directly); contains Chinese → logicZh (wait until she finishes or use AI to fill in English)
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

  /* ② AI smart-generate: append (not replace) — her existing materials must be kept */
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
      const res = await genMaterialsBatch(exps, ans('A'), true);   // true = import & organize rules (no fabrication + person normalized to first person)
      const stories = (res.stories || []).map((s, i) => { const m = normalizeMaterial(s, i); delete m._goldenDropped; return m; })
                      .filter(m => m && String(m.storyEn || '').trim());
      if(!stories.length) throw new Error('AI 没有整理出可用的素材（内容可能太短，试试多写几段）');
      store.materials = (store.materials || []).concat(stories);   // **Append, do not overwrite existing**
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

  /* ---------- initialization ---------- */
  // materials.html: render on page load (questionnaire state restored from sessionStorage, refreshing halfway doesn't lose the view)
  ready(() => {
    store = loadStore();
    if(_seasonBackfilledGet()) saveStore();   // 10/6: the season backfilled in loadStore needs one persist (only visible after cloud sync / switching devices)
    mode = restoreMode();
    render();
  });
  // Speaking page MAT tab: hang window.matGen (on tab click init reloads from DATA.materials and renders)
  // Also register "seamless re-render after cloud-sync merge", aligning behavior with the old embedded version
  // deepDig is available for programmatic calls (deep digging folded into generation flow, no manual button)
  window.matGen = { init: init, render: render, deepDig: function(){ return deepDigCoverage(false); } };
  try{
    // She reported (9/23): merge-triggered init forces mode back to result → a half-filled questionnaire gets kicked back to the material list.
    // Re-render questionnaire state in place (answers are stored in store in real time, so they still show after re-render); other views still go through init as before.
    const mergeRender = function(){
      store = loadStore();
      if(mode === 'q'){ render(); return; }
      init();
    };
    window.__hubRenderers = window.__hubRenderers || [];
    if(!window.__hubRenderers.includes(mergeRender)) window.__hubRenderers.push(mergeRender);
  }catch(_){}
})();

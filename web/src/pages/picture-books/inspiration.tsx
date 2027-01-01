import { useState } from "react";
import { ArrowUpRight, Lightbulb, Shuffle } from "lucide-react";
import { AppModal } from "@/components/ui/product/app-modal";

const ideas = {
    日常习惯: [
        ["牙刷小火车", "睡前，豆豆的牙刷变成了一列小火车。它要开过每颗牙齿，找到躲起来的饼干屑。"],
        ["玩具回家", "积木城要关灯了，每件玩具都在找自己的床。只有一只小车找不到回家的路。"],
        ["我会穿衣服", "小浣熊第一次自己穿衣服，把两只脚伸进了同一条裤腿。它想出了什么办法？"],
    ],
    情绪成长: [
        ["第一次上学", "明天要上幼儿园了，穿黄雨靴的小恐龙担心妈妈不会回来。他们约好，点心后在门口见。"],
        ["不怕黑", "小兔子怕黑，今晚它在窗边遇见了一只迷路的萤火虫。它能陪小小的光找到家吗？"],
        ["生气的云", "小熊的积木塔倒了，头顶冒出一朵打雷的小乌云。每慢慢呼出一口气，云就变一点样。"],
    ],
    交朋友: [
        ["学会分享", "两只小松鼠只找到一颗大栗子。一个想烤着吃，一个想种下去。它们会怎么商量？"],
        ["新邻居", "隔壁搬来了一只害羞的小刺猬，小狐狸试着和它打招呼，第一天只收到一片叶子。"],
        ["一起搭桥", "小鸭会游泳，小猫会搭积木。它们要把一封生日邀请信送到河对岸。"],
    ],
    自然启蒙: [
        ["雨去哪儿了", "雨停后，门口的小水洼越来越小。小鸭跟着一滴水，看看它又去了哪里。"],
        ["一粒种子", "小熊每天都去看花盆。泥土下面，一颗小种子正悄悄做着大事情。"],
        ["找颜色", "小鹿想集齐彩虹的颜色送给奶奶。邀请孩子一起在每一页寻找一种新颜色。"],
    ],
    睡前故事: [
        ["星星打哈欠", "天上有三颗小星星睡不着。晚风轻轻吹过，每次都带来一句不同的晚安。"],
        ["月亮的小被子", "小兔想给月亮盖被子。它请来一朵云，却发现月亮也在悄悄照顾它。"],
        ["森林晚安", "小狐狸提着一盏小灯，挨家挨户说晚安。最后一盏亮着的灯，会是谁家的？"],
    ],
    家庭纪念: [
        ["第一次坐火车", "一家人第一次坐火车去看外婆。窗外的田野、隧道和河流都藏着小惊喜。"],
        ["生日惊喜", "好朋友偷偷准备一份礼物，藏在大树背后。开门的时候，谁会第一个笑出来？"],
        ["和爷爷做面包", "爷爷教我揉面团。我捏了两只小耳朵，烤好后它们变成了什么？"],
    ],
    奇幻想象: [
        ["月球旅行", "小熊想知道月亮是什么味道，于是造了一架纸飞机，在梦里飞向月球。"],
        ["海底邮局", "小章鱼捡到一封写给海星的信。海底有那么多星星，哪一个才是收信人？"],
        ["口袋里的龙", "一只比纽扣还小的龙住进了我的口袋。它每打一次喷嚏，就会吹出一朵蒲公英。"],
    ],
    安全常识: [
        ["过马路", "小兔和爸爸牵着手去公园。在斑马线前，它们一起看信号灯、看两边，再安全过马路。"],
        ["商场里的约定", "小熊和妈妈约好，万一走散了，就留在安全的地方，请穿制服的工作人员帮忙。"],
        ["烫烫的汤", "小猫闻到香喷喷的汤，想立刻尝一口。它请大人帮忙，等汤凉一点再喝。"],
    ],
} as const;
const categories = Object.keys(ideas) as (keyof typeof ideas)[];
const all = Object.values(ideas).flat();

export function Inspiration({ filled, choose }: { filled: boolean; choose: (text: string) => void }) {
    const [open, setOpen] = useState(false);
    const [category, setCategory] = useState<keyof typeof ideas>("情绪成长");
    const [selected, setSelected] = useState(0);
    const pick = ideas[category][selected];
    function shuffle() {
        const pool = all.filter((item) => item !== pick);
        const next = pool[Math.floor(Math.random() * pool.length)];
        const group = categories.find((key) => ideas[key].some((item) => item === next))!;
        setCategory(group);
        setSelected(ideas[group].findIndex((item) => item === next));
        setOpen(true);
    }
    return (
        <>
            <div className="pb-options pb-prompts">
                <button type="button" onClick={() => setOpen(true)}>
                    <Lightbulb />
                    故事灵感库
                    <ArrowUpRight />
                </button>
                <button type="button" onClick={shuffle}>
                    <Shuffle />
                    随机灵感
                </button>
            </div>
            <AppModal
                open={open}
                width={620}
                title="挑一个故事开头"
                okText={filled ? "替换现有故事" : "用这个开头"}
                cancelText="返回"
                onCancel={() => setOpen(false)}
                onOk={() => {
                    choose(pick[1]);
                    setOpen(false);
                }}
            >
                <div className="pb-inspiration">
                    <div role="group" aria-label="故事主题">
                        {categories.map((key) => (
                            <button
                                type="button"
                                key={key}
                                aria-pressed={category === key}
                                onClick={() => {
                                    setCategory(key);
                                    setSelected(0);
                                }}
                            >
                                {key}
                            </button>
                        ))}
                    </div>
                    <section role="group" aria-label="故事开头">
                        {ideas[category].map(([name, text], i) => (
                            <button type="button" key={name} aria-pressed={i === selected} onClick={() => setSelected(i)}>
                                <strong>{name}</strong>
                                <span>{text}</span>
                            </button>
                        ))}
                    </section>
                    <p>{filled ? "替换后会覆盖输入框里的内容。" : ""}选好后可以继续改写，不消耗积分。</p>
                </div>
            </AppModal>
        </>
    );
}

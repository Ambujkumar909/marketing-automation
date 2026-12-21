"""Builds the synthetic evaluation set for the post-analysis cost study.

Every post is invented: fictional Indian makhana/snack D2C brands, captions written from templates in
English, Hinglish and Hindi, and flat-design creatives drawn with Pillow. Nothing is scraped and no
client data is used. Because the images are drawn from the same spec that writes the gold labels,
the labels for on-screen text, offers, festivals, people and the post type are exact by construction.

  python3 study/dataset/generate.py            writes study/dataset/cases.json and study/dataset/img/

Needs Pillow with raqm (for Devanagari shaping), the Inter fonts and FreeSans (Debian: fonts-inter,
fonts-freefont-ttf). The output is committed, so the study itself does not need Python.
Deterministic: same seed, same files.
"""
import json
import math
import os
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont  # noqa: I001

SEED = 20261221
N_PER_ARCHETYPE = 10
HERE = Path(__file__).resolve().parent
OUT = HERE / "img"
# Long edge per variant. 504 and 392 are multiples of 28 (Claude bills one token per 28 x 28 patch).
# "full" (1080 wide, as Instagram serves it) is written but not committed: its token cost is computed
# exactly from the recorded size, and the live run does not need it (it can only cost more).
SIZES = {"full": None, "768": 768, "504": 504, "392": 392}

FONT_DIRS = ["/usr/share/fonts/opentype/inter", "/usr/share/fonts/truetype/freefont"]


def font(name, size):
    for d in FONT_DIRS:
        p = os.path.join(d, name)
        if os.path.exists(p):
            return ImageFont.truetype(p, size, layout_engine=ImageFont.Layout.RAQM)
    raise SystemExit(f"font {name} not found")


BOLD = "Inter-ExtraBold.otf"
REG = "Inter-Medium.otf"
DEVA = "FreeSansBold.ttf"

PALETTES = [  # (name, rgb) - gold colour names are not scored, but kept for reference
    ("yellow", (250, 204, 21)), ("orange", (249, 115, 22)), ("red", (220, 38, 38)), ("pink", (236, 72, 153)),
    ("purple", (126, 34, 206)), ("blue", (37, 99, 235)), ("green", (22, 163, 74)), ("teal", (13, 148, 136)),
    ("cream", (253, 246, 227)), ("black", (24, 24, 27)), ("white", (250, 250, 250)), ("maroon", (127, 29, 29)),
]
BRANDS = [("Makhanauts", "makhanauts"), ("Crunchwala", "crunchwala.snacks"), ("Lotuskart", "lotuskart.in"), ("Phoolbite", "phoolbite"), ("Kernelkraft", "kernelkraft")]
FLAVOURS = ["Peri Peri", "Cheese & Herbs", "Pudina", "Himalayan Salt", "Caramel", "Tangy Tomato", "Cream & Onion", "Chaat Masala"]
FESTIVALS = [  # (name, alt names accepted, hindi greeting or None, english greeting)
    ("Diwali", ["deepavali"], "दिवाली की शुभकामनाएं", "Happy Diwali"),
    ("Holi", [], "होली की शुभकामनाएं", "Happy Holi"),
    ("Raksha Bandhan", ["rakhi"], "रक्षाबंधन की शुभकामनाएं", "Happy Raksha Bandhan"),
    ("Eid", ["eid al-fitr", "eid ul-fitr", "eid mubarak"], None, "Eid Mubarak"),
    ("Christmas", ["xmas"], None, "Merry Christmas"),
    ("Navratri", ["navaratri"], "शुभ नवरात्रि", "Happy Navratri"),
    ("Onam", [], None, "Happy Onam"),
    ("Pongal", [], None, "Happy Pongal"),
    ("Independence Day", ["15 august", "15th august"], None, "Happy Independence Day"),
    ("New Year", ["new year's", "2027"], None, "Happy New Year"),
]


def contrast(rgb):
    return (20, 20, 20) if sum(rgb) > 450 else (250, 250, 250)


class Canvas:
    def __init__(self, rnd, square=False, bg=None):
        self.w, self.h = 1080, 1080 if square else 1350
        self.bgname, self.bg = bg or rnd.choice(PALETTES)
        self.img = Image.new("RGB", (self.w, self.h), self.bg)
        self.d = ImageDraw.Draw(self.img)
        self.ink = contrast(self.bg)
        self.rnd = rnd

    def text(self, s, y, size, f=BOLD, fill=None, x=None, maxw=980, anchor="ma"):
        fnt = font(f, size)
        while self.d.textlength(s, font=fnt) > maxw and size > 14:
            size -= 4
            fnt = font(f, size)
        self.d.text((x if x is not None else self.w // 2, y), s, font=fnt, fill=fill or self.ink, anchor=anchor)
        return y + int(size * 1.2)

    def lines(self, ls, y, size, f=BOLD, fill=None, gap=1.2, x=None, anchor="ma"):
        for s in ls:
            y = self.text(s, y, size, f, fill, x=x, anchor=anchor) + int(size * (gap - 1.2))
        return y

    def pack(self, cx, cy, brand, flavour, scale=1.0, colour=None):
        w, h = int(300 * scale), int(420 * scale)
        col = colour or self.rnd.choice([c for n, c in PALETTES if c != self.bg])
        x0, y0 = cx - w // 2, cy - h // 2
        self.d.rounded_rectangle([x0 + 10, y0 + 14, x0 + w + 10, y0 + h + 14], 36, fill=(0, 0, 0))  # shadow
        self.d.rounded_rectangle([x0, y0, x0 + w, y0 + h], 36, fill=col, outline=(30, 30, 30), width=4)
        self.d.rectangle([x0 + 20, y0 + 18, x0 + w - 20, y0 + 34], fill=(230, 230, 230))
        ink = contrast(col)
        self.d.text((cx, y0 + int(h * 0.28)), brand, font=font(BOLD, int(40 * scale)), fill=ink, anchor="mm")
        self.d.ellipse([cx - int(70 * scale), y0 + int(h * 0.42), cx + int(70 * scale), y0 + int(h * 0.42) + int(110 * scale)], fill=(245, 240, 225), outline=ink, width=3)
        self.d.text((cx, y0 + int(h * 0.82)), flavour, font=font(REG, int(30 * scale)), fill=ink, anchor="mm")

    def person(self, cx, base, scale=1.0, colour=None):
        col = colour or self.rnd.choice([(59, 130, 246), (234, 88, 12), (22, 163, 74), (168, 85, 247), (14, 116, 144)])
        skin = self.rnd.choice([(141, 85, 36), (198, 134, 66), (224, 172, 105), (120, 70, 40)])
        r = int(48 * scale)
        body_h = int(190 * scale)
        self.d.rounded_rectangle([cx - int(70 * scale), base - body_h, cx + int(70 * scale), base], int(40 * scale), fill=col)
        self.d.ellipse([cx - r, base - body_h - 2 * r - 6, cx + r, base - body_h - 6], fill=skin)
        self.d.ellipse([cx - r + 4, base - body_h - 2 * r - 12, cx + r - 4, base - body_h - 2 * r + int(30 * scale)], fill=(25, 20, 20))

    def diya(self, cx, cy):
        self.d.chord([cx - 60, cy - 30, cx + 60, cy + 40], 0, 180, fill=(180, 83, 9))
        self.d.ellipse([cx - 14, cy - 70, cx + 14, cy - 10], fill=(251, 191, 36))
        self.d.ellipse([cx - 7, cy - 52, cx + 7, cy - 22], fill=(254, 243, 199))

    def bowl(self, cx, cy, s=1.0):
        self.d.chord([cx - int(170 * s), cy - int(90 * s), cx + int(170 * s), cy + int(110 * s)], 0, 180, fill=(120, 53, 15))
        for _ in range(26):
            x = cx + self.rnd.randint(-int(140 * s), int(140 * s))
            y = cy + self.rnd.randint(-int(30 * s), int(20 * s))
            self.d.ellipse([x - 22, y - 18, x + 22, y + 18], fill=(250, 245, 230), outline=(200, 190, 170))

    def confetti(self, n=60):
        for _ in range(n):
            x, y = self.rnd.randint(0, self.w), self.rnd.randint(0, self.h)
            c = self.rnd.choice([c for _, c in PALETTES])
            self.d.rectangle([x, y, x + 14, y + 8], fill=c)

    def kitchen(self):
        self.d.rectangle([0, int(self.h * 0.62), self.w, self.h], fill=(214, 211, 209))
        self.d.rectangle([0, int(self.h * 0.6), self.w, int(self.h * 0.63)], fill=(120, 113, 108))
        for i in range(4):
            self.d.rectangle([80 + i * 250, 60, 280 + i * 250, 300], outline=(120, 113, 108), width=6)
        self.d.rectangle([700, int(self.h * 0.5), 980, int(self.h * 0.6)], fill=(68, 64, 60))
        self.d.ellipse([740, int(self.h * 0.52), 820, int(self.h * 0.56)], outline=(239, 68, 68), width=6)

    def outdoor(self):
        for y in range(int(self.h * 0.55)):
            t = y / (self.h * 0.55)
            self.d.line([(0, y), (self.w, y)], fill=(int(125 + 100 * t), int(190 + 40 * t), 250))
        self.d.rectangle([0, int(self.h * 0.55), self.w, self.h], fill=(74, 140, 60))
        self.d.ellipse([820, 80, 960, 220], fill=(253, 224, 71))
        self.d.ellipse([120, int(self.h * 0.66), 760, int(self.h * 0.82)], fill=(56, 120, 160))
        for _ in range(7):
            x = self.rnd.randint(170, 700)
            y = self.rnd.randint(int(self.h * 0.68), int(self.h * 0.78))
            self.d.ellipse([x - 26, y - 14, x + 26, y + 14], fill=(34, 120, 60))
            self.d.ellipse([x - 10, y - 26, x + 10, y - 6], fill=(244, 114, 182))

    def store(self):
        self.d.rectangle([60, 260, 1020, self.h - 120], fill=(231, 229, 228), outline=(87, 83, 78), width=8)
        for i in range(4):
            y = 420 + i * 220
            if y > self.h - 140:
                break
            self.d.rectangle([60, y, 1020, y + 14], fill=(87, 83, 78))
            for j in range(7):
                c = self.rnd.choice([c for _, c in PALETTES])
                self.d.rounded_rectangle([90 + j * 132, y - 130, 190 + j * 132, y - 4], 12, fill=c, outline=(40, 40, 40))

    def save(self, path):
        self.img.save(path, "JPEG", quality=88, optimize=True)


def stem_case(rnd, idx):
    brand, handle = rnd.choice(BRANDS)
    return brand, handle, rnd.choice(FLAVOURS)


# Each archetype returns (slides: [Canvas], caption, media_type, gold). Gold fields left as None are not scored.
def a_discount(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    pct = rnd.choice([10, 15, 20, 25, 30, 40, 50])
    day = rnd.choice(["31 Oct", "15 Nov", "Sunday", "30 Jun", "5 Jan"])
    c = Canvas(rnd)
    y = c.text(f"FLAT {pct}% OFF", 110, 150)
    c.text("on every pack", y + 10, 64, REG)
    c.pack(540, 760, brand, flav)
    small = f"*Valid till {day}. T&C apply."
    c.text(small, c.h - 90, 26, REG)
    image_only = rnd.random() < 0.5
    caps = (
        [f"Snack more, pay less 😋 Link in bio!", f"Weekend treat sorted 🛒 Shop now on our website.", f"Aapka favourite {flav} ab aur sasta 😉 Link in bio"]
        if image_only
        else [f"SALE IS LIVE 🎉 Flat {pct}% off on every pack till {day}. Shop now.", f"Flat {pct}% off sitewide! Code not needed, link in bio 🛒", f"Sale shuru! Har pack pe {pct}% off, sirf {day} tak. Order now!"]
    )
    k = rnd.randrange(3)
    cta = ["link-in-bio", "buy", "link-in-bio"][k] if image_only else ["buy", "link-in-bio", "buy"][k]
    gold = dict(format=["static", "product-close-up"], hook_type=None if image_only else ["offer", "bold-claim"], offer="discount", offer_key=f"{pct}%",
                cta=cta, people="none", setting="graphic", festival="", themes=["offer"], screen=f"FLAT {pct}% OFF on every pack", small=day, image_only=image_only)
    return [c], caps[k], "IMAGE", gold


def a_festival_greeting(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    name, alts, hindi, eng = FESTIVALS[i % len(FESTIVALS)]
    use_hi = hindi is not None and rnd.random() < 0.5
    c = Canvas(rnd)
    c.confetti(40)
    if use_hi:
        c.text(hindi, 160, 84, DEVA)
        screen = hindi
    else:
        c.text(eng, 160, 110)
        screen = eng
    c.text(f"from team {brand}", 330, 44, REG)
    if name == "Diwali":
        for k in range(5):
            c.diya(180 + k * 180, 900)
    else:
        c.pack(540, 820, brand, flav, 0.9)
    image_only = rnd.random() < 0.4
    caps = (["Wishing you and your family joy and light ✨", "Celebrate with the ones you love ❤️ #festivevibes", "Sabko dher saari khushiyaan 🎊"]
            if image_only else [f"{eng} from all of us at {brand} ✨", f"{eng}! Spread the sweetness, not the calories 😄", f"{eng} 🎊 Khushiyon bhara tyohaar ho aapka!"])
    gold = dict(format=["static"], hook_type=None, offer="none", offer_key=None, cta="none", people="none", setting="graphic",
                festival=name, festival_alts=alts, themes=["festival"], screen=screen, small=None, image_only=image_only)
    return [c], rnd.choice(caps), "IMAGE", gold


def a_hamper(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    name, alts, hindi, eng = rnd.choice([FESTIVALS[0], FESTIVALS[2], FESTIVALS[4], FESTIVALS[9]])
    price = rnd.choice([499, 699, 899, 1199, 1499])
    c = Canvas(rnd)
    y = c.text(f"{name} Gift Hampers", 100, 92)
    c.text(f"Combo of 4 at ₹{price}", y + 20, 60, REG)
    c.d.rounded_rectangle([240, 560, 840, 1080], 30, fill=(127, 29, 29), outline=(250, 204, 21), width=10)
    c.d.rectangle([520, 560, 560, 1080], fill=(250, 204, 21))
    c.d.rectangle([240, 790, 840, 830], fill=(250, 204, 21))
    image_only = rnd.random() < 0.4
    k = rnd.randrange(3)
    caps = ([f"The perfect {name} gift is here 🎁 Order now, link in bio!", f"Gifting season is on 🎀 Shop the hampers on our website.", f"Is {name} kuch healthy gift karo 🎁 Link in bio"]
            if image_only else [f"{name} hampers are live 🎁 4 flavours for just ₹{price}. Order now, link in bio!", f"Combo alert: our {name} hamper, 4 packs at ₹{price} 🎀 Shop now.", f"{name} special combo sirf ₹{price} mein 🎁 Link in bio"])
    cta = ["link-in-bio", "buy", "link-in-bio"][k]
    gold = dict(format=["static", "product-close-up"], hook_type=None, offer="bundle", offer_key=str(price), cta=cta, people="none", setting="graphic",
                festival=name, festival_alts=alts, themes=["gifting", "festival", "offer"], themes_core=["gifting", "festival"], screen=f"{name} Gift Hampers Combo of 4 at ₹{price}", small=None, image_only=image_only)
    return [c], caps[k], "IMAGE", gold


def a_protein(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    g = rnd.choice([5, 6, 7, 8, 9, 10, 12])
    c = Canvas(rnd)
    c.text(f"{g}g PROTEIN", 120, 140)
    y = c.lines(["Roasted, not fried", "No palm oil", "Gluten free"], 330, 56, REG, gap=1.5)
    c.pack(540, 1000, brand, flav, 0.8)
    image_only = rnd.random() < 0.5
    k = rnd.randrange(3)
    caps = (["Your post-gym snack is sorted 💪", "Fuel up the smart way 💪 #fitness", "Gym ke baad ka perfect snack 💪"]
            if image_only else [f"Did you know? One pack has {g}g of protein. Perfect after the gym 💪", f"{g}g protein per pack. Roasted, not fried 💪", f"Ek pack mein {g}g protein 💪 Gym ke baad best snack!"])
    hook = None if image_only else [["question"], ["number", "bold-claim"], ["number", "bold-claim"]][k]
    gold = dict(format=["static", "product-close-up"], hook_type=hook, offer="none", offer_key=None, cta="none", people="none", setting="graphic",
                festival="", themes=["protein", "health"], screen=f"{g}g PROTEIN Roasted, not fried No palm oil Gluten free", small=None, image_only=image_only)
    return [c], caps[k], "IMAGE", gold


def a_recipe(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    dish, items = rnd.choice([("Makhana Chaat", ["1 cup makhana", "Onion, tomato", "Lemon juice", "Chaat masala"]),
                              ("Makhana Kheer", ["2 cups milk", "1 cup makhana", "Sugar", "Cardamom"]),
                              ("Masala Makhana", ["2 cups makhana", "1 tsp ghee", "Turmeric", "Red chilli"]),
                              ("Makhana Trail Mix", ["Makhana", "Almonds", "Raisins", "Pumpkin seeds"])])
    mins = rnd.choice([5, 10, 15])
    c1 = Canvas(rnd)
    c1.kitchen()
    c1.text(f"{dish} in {mins} min", 360, 84, fill=(24, 24, 27))
    c1.bowl(540, 960, 1.3)
    c2 = Canvas(rnd, bg=("cream", (253, 246, 227)))
    c2.text("You need", 110, 90)
    c2.lines(items, 300, 62, REG, gap=1.6)
    c2.text("Toss, serve, enjoy!", 1100, 60)
    k = rnd.randrange(3)
    caps = [f"{mins}-minute {dish.lower()} 🥗 Save this for later!", f"Weekend recipe: {dish} 🥣 Save this post and try it!", f"Sirf {mins} minute mein {dish} 😋 Save karo, baad mein try karo!"]
    gold = dict(format=["recipe", "carousel"], hook_type=[["number"], None, ["number"]][k], offer="none", offer_key=None, cta="save", people="none", setting=None,
                festival="", themes=["recipe"], screen=f"{dish} in {mins} min", small=None, image_only=False)
    return [c1, c2], caps[k], "CAROUSEL_ALBUM", gold


def a_giveaway(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    n = rnd.choice([2, 3])
    c = Canvas(rnd)
    c.confetti(80)
    c.text("GIVEAWAY", 140, 150)
    c.lines([f"Tag {n} friends", "Follow us", "Win a month of snacks"], 420, 64, REG, gap=1.5)
    c.pack(540, 1030, brand, flav, 0.75)
    k = rnd.randrange(3)
    caps = [f"GIVEAWAY 🎁 Tag {n} friends who love snacks to win a month of makhana!", f"It's giveaway time 🎉 Comment and tag {n} friends to enter. Winners on Friday!",
            f"Giveaway alert 🎁 {n} doston ko tag karo aur jeeto ek mahine ke snacks!"]
    gold = dict(format=["static"], hook_type=["offer", "bold-claim"], offer="giveaway", offer_key=None, cta="comment", people="none", setting="graphic",
                festival="", themes=["offer"], screen=f"GIVEAWAY Tag {n} friends Follow us Win a month of snacks", small=None, image_only=False)
    return [c], caps[k], "IMAGE", gold


def a_launch(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    c = Canvas(rnd)
    c.text("NEW", 90, 170)
    c.text(f"{flav} flavour", 300, 80)
    c.pack(540, 840, brand, flav, 1.1)
    image_only = rnd.random() < 0.4
    k = rnd.randrange(3)
    caps = (["Something new just dropped 👀 Link in bio", "Guess the flavour? 👀 Comment below!", "Naya kuch aaya hai 👀 Link in bio"]
            if image_only else [f"New flavour alert 🧀 {flav} is here. Try it first on our website.", f"Introducing {flav}! Our boldest flavour yet 🔥 Shop now.", f"Naya flavour aa gaya: {flav} 🔥 Link in bio"])
    cta = (["link-in-bio", "comment", "link-in-bio"] if image_only else ["buy", "buy", "link-in-bio"])[k]
    gold = dict(format=["static", "product-close-up"], hook_type=None, offer="launch", offer_key=None, cta=cta, people="none", setting="graphic",
                festival="", themes=["offer", "taste"], themes_core=["offer"], screen=f"NEW {flav} flavour", small=None, image_only=image_only)
    return [c], caps[k], "IMAGE", gold


def a_farm(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    c = Canvas(rnd)
    c.outdoor()
    n = rnd.choice([1, 2, 3])
    for k in range(n):
        c.person(260 + k * 240, int(c.h * 0.97), 0.9)
    c.text("From the ponds of Bihar", 300, 66, fill=(24, 24, 27))
    k = rnd.randrange(3)
    caps = ["Where does makhana come from? A day at the lotus farms in Bihar 🌸", "Meet the farmers behind every pack 🌸 Hand-picked from the ponds of Mithila.", "Har pack ke peeche hain hamare kisaan 🌸 Bihar ke talaab se aapke ghar tak."]
    gold = dict(format=["static"], hook_type=[["question"], None, None][k], offer="none", offer_key=None, cta="none", people="one" if n == 1 else "group", setting="outdoor",
                festival="", themes=["behind-the-scenes"], screen="From the ponds of Bihar", small=None, image_only=False)
    return [c], caps[k], "IMAGE", gold


def a_myth(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    myth, fact = rnd.choice([("Makhana is fattening", "It is low in calories"), ("Roasted snacks are fried", "Ours are slow roasted"),
                             ("Healthy means tasteless", "Try our Peri Peri"), ("Snacking is always bad", "Pick high-fibre snacks")])
    c = Canvas(rnd, bg=("white", (250, 250, 250)))
    c.d.rectangle([0, 0, 540, c.h], fill=(254, 226, 226))
    c.d.rectangle([540, 0, 1080, c.h], fill=(220, 252, 231))
    c.text("MYTH", 200, 90, x=270, fill=(153, 27, 27))
    c.text("FACT", 200, 90, x=810, fill=(21, 128, 61))
    for col, s in ((270, myth), (810, fact)):
        words = s.split()
        c.lines([" ".join(words[:2]), " ".join(words[2:])], 520, 50, REG, fill=(24, 24, 27), x=col)
    k = rnd.randrange(3)
    caps = ["Kya makhana fattening hai? Myth vs fact 👇", "Myth or fact? Swipe your thoughts in the comments 👇", "Let's bust a snack myth today 🧐 Comment if you believed this!"]
    gold = dict(format=["static"], hook_type=[["question"], ["question"], None][k], offer="none", offer_key=None, cta=["none", "comment", "comment"][k], people="none", setting="graphic",
                festival="", themes=["education", "health"], themes_core=["education"], screen=f"MYTH {myth} FACT {fact}", small=None, image_only=False)
    return [c], caps[k], "IMAGE", gold


def a_collab(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    creator = rnd.choice(["@fitwithriya", "@chefkabir.eats", "@snacktime.with.tanu", "@delhifoodtrail"])
    c = Canvas(rnd)
    c.person(380, 1150, 1.4)
    c.pack(760, 860, brand, flav, 0.8)
    c.text(f"{brand} x {creator}", 120, 60)
    k = rnd.randrange(3)
    caps = [f"We teamed up with {creator} for a snack swap challenge 🤝 Watch the full video!", f"Our favourite collab is here 🤝 {creator} tries every flavour. Follow for part 2!",
            f"{creator} ke saath ek mazedaar collab 🤝 Full video dekho!"]
    gold = dict(format=["static", "ugc", "talking-head"], hook_type=None, offer="none", offer_key=None, cta=[None, "follow", None][k], people="one", setting=None,
                festival="", themes=["collab"], screen=f"{brand} x {creator}", small=None, image_only=False)
    return [c], caps[k], "IMAGE", gold


def a_closeup(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    c = Canvas(rnd, square=True)
    c.d.ellipse([140, 760, 940, 900], fill=tuple(max(0, x - 40) for x in c.bg))
    c.pack(540, 520, brand, flav, 1.2)
    for _ in range(12):
        x, y = rnd.randint(150, 930), rnd.randint(820, 1000)
        c.d.ellipse([x - 24, y - 18, x + 24, y + 18], fill=(250, 245, 230), outline=(200, 190, 170))
    k = rnd.randrange(3)
    caps = ["4 pm and the cravings hit 😩 Reach for the crunch, not the samosa.", f"That {flav} crunch though 🤤", "Shaam ki bhookh ka crunchy jawab 🤤"]
    gold = dict(format=["product-close-up", "static"], hook_type=[["number"], None, None][k], offer="none", offer_key=None, cta="none", people="none", setting=None,
                festival="", themes=["taste"], screen="", small=None, image_only=False)
    return [c], caps[k], "IMAGE", gold


def a_meme(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    c = Canvas(rnd, bg=("white", (250, 250, 250)))
    top, bottom = rnd.choice([("Me at 4 pm", "Me after one pack"), ("Diet starts Monday", "Me on Monday"), ("When someone says snacks", "Me")])
    c.d.rectangle([40, 160, 1040, 700], fill=(203, 213, 225))
    c.d.rectangle([40, 780, 1040, 1310], fill=(254, 240, 138))
    c.person(540, 690, 1.0)
    c.person(540, 1300, 1.0)
    c.text(top, 60, 70, fill=(24, 24, 27))
    c.text(bottom, 715, 56, fill=(24, 24, 27))
    k = rnd.randrange(3)
    caps = ["Tag that friend 😂", "Too relatable? 😂 #snacktime", "Kaun kaun relate kar raha hai? 😂"]
    gold = dict(format=["meme"], hook_type=None, offer="none", offer_key=None, cta=["comment", None, None][k], people="one", setting=None,
                festival="", themes=["taste"], themes_core=[], screen=f"{top} {bottom}", small=None, image_only=False)
    return [c], caps[k], "IMAGE", gold


def a_shipping(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    amt = rnd.choice([299, 399, 499, 599, 999])
    c = Canvas(rnd)
    c.text("FREE SHIPPING", 160, 120)
    c.text(f"on orders above ₹{amt}", 320, 60, REG)
    c.d.rounded_rectangle([290, 640, 790, 900], 20, fill=(41, 37, 36))
    c.d.ellipse([340, 860, 440, 960], fill=(24, 24, 27))
    c.d.ellipse([640, 860, 740, 960], fill=(24, 24, 27))
    image_only = rnd.random() < 0.5
    k = rnd.randrange(3)
    caps = (["Stock up this weekend 🚚 Link in bio", "Your pantry called 🚚 Shop now!", "Weekend pe stock bhar lo 🚚 Link in bio"]
            if image_only else [f"Free shipping on orders above ₹{amt} this weekend only 🚚", f"No delivery charges above ₹{amt} 🚚 Shop now!", f"₹{amt} se upar free delivery 🚚 Link in bio"])
    cta = (["link-in-bio", "buy", "link-in-bio"] if image_only else [None, "buy", "link-in-bio"])[k]
    gold = dict(format=["static"], hook_type=None, offer="free-shipping", offer_key=str(amt), cta=cta, people="none", setting="graphic",
                festival="", themes=["offer"], screen=f"FREE SHIPPING on orders above ₹{amt}", small=None, image_only=image_only)
    return [c], caps[k], "IMAGE", gold


def a_reel(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    topic, theme = rnd.choice([("3 snacks under 100 calories", "health"), ("I tried every flavour", "taste"), ("How we roast makhana", "behind-the-scenes"), ("Pre-workout vs post-workout", "protein")])
    c = Canvas(rnd)
    c.person(540, 1250, 1.8)
    c.text(topic, 140, 70)
    c.text("Watch till the end", 300, 44, REG)
    k = rnd.randrange(2)
    caps = [f"{topic} 👀 Watch till the end!", f"{topic}. Which one is your pick? Comment below 👇"]
    gold = dict(format=["reel", "talking-head"], hook_type=None, offer="none", offer_key=None, cta=[None, "comment"][k], people="one", setting=None,
                festival="", themes=[theme], screen=f"{topic} Watch till the end", small=None, image_only=False)
    return [c], caps[k], "VIDEO", gold


def a_corporate(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    c = Canvas(rnd)
    c.text("Corporate Gifting", 140, 100)
    c.text("Custom boxes with your logo", 290, 50, REG)
    for k in range(3):
        c.d.rounded_rectangle([120 + k * 300, 640, 360 + k * 300, 900], 16, fill=(30, 58, 138), outline=(250, 204, 21), width=6)
    c.text("Bulk orders: DM us", 1060, 60)
    image_only = rnd.random() < 0.4
    k = rnd.randrange(2)
    caps = (["Make your team smile this season 🎁", "Thank your clients the healthy way 🎁"]
            if image_only else ["Corporate gifting? DM us for bulk orders of custom gift boxes.", "Planning gifts for your team? We do custom boxes with your logo. DM us for bulk orders 🎁"])
    gold = dict(format=["static"], hook_type=None, offer="none", offer_key=None, cta="none" if image_only else "dm", people="none", setting="graphic",
                festival="", themes=["gifting"], screen="Corporate Gifting Custom boxes with your logo Bulk orders: DM us", small=None, image_only=image_only)
    return [c], caps[k], "IMAGE", gold


def a_store(rnd, i):
    brand, handle, flav = stem_case(rnd, i)
    city = rnd.choice(["Mumbai", "Pune", "Jaipur", "Bengaluru", "Delhi"])
    c = Canvas(rnd)
    c.store()
    c.text(f"Now in stores across {city}", 110, 64)
    k = rnd.randrange(2)
    caps = [f"Spotted us on the shelf yet? 🛒 Now available in stores across {city}.", f"Ab {city} ke stores mein bhi 🛒 Tag us when you find us!"]
    gold = dict(format=["static"], hook_type=[["question"], None][k], offer="none", offer_key=None, cta=[None, "comment"][k], people="none", setting="store",
                festival="", themes=["other"], screen=f"Now in stores across {city}", small=None, image_only=False)
    return [c], caps[k], "IMAGE", gold


ARCHETYPES = [a_discount, a_festival_greeting, a_hamper, a_protein, a_recipe, a_giveaway, a_launch, a_farm, a_myth, a_collab,
              a_closeup, a_meme, a_shipping, a_reel, a_corporate, a_store]


def shrink(img, edge):
    if edge is None:
        return img
    im = img.copy()
    im.thumbnail((edge, edge), Image.LANCZOS)
    return im


def main():
    rnd = random.Random(SEED)
    for s in SIZES:
        (OUT / s).mkdir(parents=True, exist_ok=True)
    cases = []
    n = 0
    for a in ARCHETYPES:
        for i in range(N_PER_ARCHETYPE):
            n += 1
            slides, caption, media_type, gold = a(rnd, i)
            brand = None
            cid = f"p{n:03d}"
            files = []
            for k, cv in enumerate(slides, 1):
                name = f"{cid}_{k}.jpg"
                for s, edge in SIZES.items():
                    shrink(cv.img, edge).save(OUT / s / name, "JPEG", quality=85, optimize=True)
                files.append({"name": name, "width": cv.w, "height": cv.h})
            gold = {k: v for k, v in gold.items() if v is not None or k in ("hook_type", "cta", "people", "setting")}
            cases.append({"id": cid, "archetype": a.__name__[2:], "media_type": media_type, "caption": caption, "images": files, "gold": gold})
    (HERE / "cases.json").write_text(json.dumps({"about": __doc__.strip().split("\n")[0], "seed": SEED, "sizes": SIZES, "cases": cases}, ensure_ascii=False, indent=1))
    print(len(cases), "cases")


if __name__ == "__main__":
    main()

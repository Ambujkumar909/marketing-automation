// Every sentence autopilot may use, for crunchy snacks. Nothing here is written while Relay runs: the
// owner reads this list and signs it with the switch, a copy is kept with the signature, and a post is put
// together only from that copy. So wording nobody approved cannot be posted, however a model, a competitor's
// caption or a comment is worded.
//
// Rules for a line (tests hold every one of them): no health, body, ingredient, purity, price, origin or
// "best" wording, no promise, no number that could be read as a fact about the product, no other brand.
// {p} is the product as named on the pack, {b} the brand.
//
// hooks: big words on the picture. openers: first line of the caption. lines, when: slides 2 and 3.
// parts and days say when a moment makes sense; months are 1 to 12; not: flavours it does not suit.

import { readFileSync } from 'node:fs'

export const LANGUAGES = ['english', 'hinglish', 'hindi']

export const MOMENTS = {
  crunch: { label: 'The crunch', theme: 'taste' },
  sharing: { label: 'Sharing a bowl', theme: 'taste' },
  midnight: { label: 'Late at night', theme: 'taste', parts: ['evening', 'night'] },
  movie: { label: 'Watching a film', theme: 'taste', parts: ['evening', 'night'] },
  match: { label: 'Watching a match', theme: 'taste', parts: ['afternoon', 'evening', 'night'] },
  chai: { label: 'With chai', theme: 'recipe', parts: ['morning', 'afternoon', 'evening'] },
  desk: { label: 'At the desk', theme: 'recipe', days: 'weekday', parts: ['morning', 'afternoon'] },
  train: { label: 'On a journey', theme: 'recipe' },
  study: { label: 'Study break', theme: 'recipe' },
  guests: { label: 'Guests at home', theme: 'recipe' },
  rain: { label: 'Rainy day', theme: 'recipe', months: [6, 7, 8, 9] },
  weekend: { label: 'Slow weekend', theme: 'recipe', days: 'weekend' },
  bowl: { label: 'Ways to serve', theme: 'recipe', not: ['chocolate', 'choco', 'caramel'] },
  gifting: { label: 'Taking some along', theme: 'gifting' },
}

const english = {
  moments: {
    crunch: {
      hooks: ['Louder than your group chat', 'Can you eat just one?', 'One handful is a myth', 'Crunch first, talk later'],
      openers: ['Turn the volume up. Or just open the pack.', 'Who else can hear this picture?', 'Two sounds we love: the pack opening and the first crunch.', 'Some snacks whisper. This one does not.'],
      lines: ['You can hear this picture', 'Warning: people will look up'],
      when: ['Open it when the room is too quiet', 'Take it where silence is not a rule'],
      bodies: ['{p} has one job and does it loudly.', 'Pour {p} into a bowl and see how long the bowl stays full.'],
    },
    sharing: {
      hooks: ['Sharing is optional', 'Who finished the bowl?', 'Four hands, one bowl', 'Mine. Also mine.'],
      openers: ['There are two kinds of people: those who share and those who hide the pack.', 'Who finished it? Nobody is saying anything.', 'House rule: whoever opens the pack passes it around.', 'Someone took extra. The bowl knows.'],
      lines: ['Ask before you dip in', 'The bowl remembers'],
      when: ['For friends who say they are not hungry', 'Keep it in the middle of the table'],
      bodies: ['{p} in the middle, hands from every side.', 'Open {p} and find out who your friends are.'],
    },
    midnight: {
      hooks: ['The 11 pm kitchen raid', 'Are you still awake?', 'Tiptoe to the kitchen', 'Quiet house, loud snack'],
      openers: ['11 pm. The house is asleep. The pack is not.', 'Who else opens the kitchen door very, very slowly?', 'The only trouble with a midnight crunch is that everyone hears it.', 'The last episode always needs a snack.'],
      lines: ['Chew softly, if you can', 'Nobody has to know'],
      when: ['After the last episode, before the next', 'When the fridge has let you down'],
      bodies: ['Keep {p} on the lowest shelf. You will not need the light.', '{p} is for the hour when dinner feels like yesterday.'],
    },
    movie: {
      hooks: ['Movie night has a hero', 'Which film, which flavour?', 'Play. Crunch. Repeat.', 'Three hours, one bowl'],
      openers: ['Press play. Pass the bowl.', 'What is on your watchlist?', 'Two hours of film, five minutes of snacks. It is always like this.', 'The trailers are over and so is half the bowl.'],
      lines: ['Gone before the interval', 'Louder than the background score'],
      when: ['Open it before the titles roll', 'For the film you know by heart'],
      bodies: ['Put {p} next to the remote and you are ready.', '{p}, a sofa and nobody asking about the plot.'],
    },
    match: {
      hooks: ['Match nights need crunch', 'Which team is yours?', 'Last over, last handful', 'Six balls, six pieces'],
      openers: ['On match days the bowl empties first.', 'Which team makes you the most nervous?', 'One ball left, one handful left.', 'Nervous eaters know exactly what this is for.'],
      lines: ['For people who cannot sit still', 'Nervous hands need something'],
      when: ['Open it at the toss', 'Save some for the last over'],
      bodies: ['{p} goes round the sofa faster than the score.', 'Keep {p} close when the match gets close.'],
    },
    chai: {
      hooks: ['Chai called. It wants crunch.', 'Chai or coffee with this?', '5 pm, sorted', 'The chai has company'],
      openers: ['The kettle is on. You know the rest.', 'Chai with what? We have an answer.', '5 pm. Kettle on. Phone away.', 'There is chai, and then there is chai with something crunchy.'],
      lines: ['Biscuits are a little worried', 'Dip nothing. Just crunch.'],
      when: ['Open it when the kettle whistles', 'For the second cup too'],
      bodies: ['{p} next to the cup, and the evening slows down a little.', 'Pour the chai, open {p} and sit down properly for once.'],
    },
    desk: {
      hooks: ['Your desk drawer needs this', 'What is in your drawer?', '4 pm. Drawer. Crunch.', 'Mute yourself first'],
      openers: ['The meeting could have been an email. The snack could not.', 'What do you keep in your desk drawer?', '4 pm. The meeting is still going on.', 'Snacking on a call? Mute yourself first.'],
      lines: ['Crunch now, reply later', 'Colleagues will come over'],
      when: ['For the slow hour after lunch', 'Between two meetings'],
      bodies: ['Keep {p} at your desk and you will suddenly have many friends.', '{p} does not answer emails. That is why we like it.'],
    },
    train: {
      hooks: ['Window seat, crunchy snack', 'Are we there yet?', 'Three things: bag, ticket, this', 'Pack one for the train'],
      openers: ['Window seat booked. Snack packed.', 'What do you always pack for a train journey?', 'Three things for the journey: ticket, charger, this.', 'The person on the next berth will want some.'],
      lines: ['Goes well with old songs', 'The next berth is watching'],
      when: ['Open it after the first station', 'For the stretch with no network'],
      bodies: ['Put {p} at the top of the bag, not at the bottom.', '{p} and a window seat. The journey can take its time.'],
    },
    study: {
      hooks: ['Notes open, pack open', 'How many pages left?', 'One page, one piece', 'Study break, on time'],
      openers: ['The notes are open. So is the pack.', 'How many pages are left? Do not count.', 'One chapter, one handful. That is the rule.', 'Everyone deserves a break that makes a sound.'],
      lines: ['Highlighters are not snacks', 'The syllabus can wait a minute'],
      when: ['For the break you promised yourself', 'When the page starts looking back at you'],
      bodies: ['Keep {p} next to the notes and take the break you earned.', '{p} will not finish the chapter for you. It will sit with you.'],
    },
    guests: {
      hooks: ['Open, pour, smile', 'Guests at the door?', 'Two minutes to serve', 'The bell just rang'],
      openers: ['Open, pour, pretend you planned it.', 'Guests are here. What is in the kitchen?', 'Two minutes, one bowl, zero panic.', 'Nobody visits for the small talk alone.'],
      lines: ['Looks planned. It was not.', 'The bowl speaks first'],
      when: ['Keep a pack for surprise visits', 'Serve it while the chai is on'],
      bodies: ['Pour {p} into your good bowl and take the credit.', '{p} on the table, and the talking starts by itself.'],
    },
    rain: {
      hooks: ['Rain, chai, crunch', 'Raining at your place?', 'Two cups and a cloud', 'The window is calling'],
      openers: ['It smells like rain and someone is asking for snacks.', 'Is it raining at your place too?', 'Two cups of chai, one window, no plans.', 'Rain outside, crunch inside.'],
      lines: ['Pakoras get a day of rest', 'The umbrella can wait'],
      when: ['Open it when the first drops fall', 'For evenings when nobody goes out'],
      bodies: ['{p}, a window and nowhere to be.', 'When the rain starts, {p} is already on the table.'],
    },
    weekend: {
      hooks: ['Weekend plans: this', 'Any weekend plans?', 'Two days, many snacks', 'Do nothing, loudly'],
      openers: ['Weekend plan: sofa, bowl, nothing else.', 'What is your plan today? Ours is crunchy.', 'Two days to do nothing properly.', 'The alarm is resting and so are we.'],
      lines: ['No agenda. Only crunch.', 'The sofa agrees'],
      when: ['Open it between two naps', 'From late breakfast to later lunch'],
      bodies: ['{p} and a day without a calendar.', 'Let the bowl of {p} sit where you sit.'],
    },
    bowl: {
      hooks: ['Bowl first, questions later', 'Bowl or straight from the pack?', 'Three ways to serve it', 'Your chaat wants a crown'],
      openers: ['Put it on your chaat once and see.', 'How do you eat yours: from a bowl or from the pack?', 'Three ways: in a bowl, on your chaat, straight from the pack.', 'Some people pour it into a bowl. Some people are honest.'],
      lines: ['On chaat, in soup or on its own', 'Straight from the pack counts'],
      when: ['Add it last, just before serving', 'For bowls that need a louder top'],
      bodies: ['Scatter {p} over your evening chaat just before serving.', 'Tip {p} into a bowl, or skip the bowl. We will not tell.'],
    },
    gifting: {
      hooks: ['Never go empty-handed', 'Who gets this pack?', 'One for them, one for you', 'A small crunchy hello'],
      openers: ['A small gift that does not wait for a date.', 'Who would you give your last pack to?', 'One pack for them, one for the way.', 'Never visit empty-handed. Someone always notices.'],
      lines: ['Small gift, loud reaction', 'Wrapping is optional'],
      when: ['For the neighbour who keeps your parcels', 'For the friend who always brings something'],
      bodies: ['Take {p} along and watch who opens it first.', '{p} says hello so you do not have to forward a message.'],
    },
  },
  ctas: ['Tag your snack partner', 'Save for snack time', 'Tell us your flavour', 'Send this to a friend', 'Pick your flavour', 'Who gets the last one?'],
  asks: ['Tag the person who would finish this first.', 'Tell us: bowl or straight from the pack?', 'Which flavour is yours?', 'Save this for your next snack run.', 'Send it to someone who owes you a snack.', 'Who are you sharing this with?'],
  flavours: {
    mint: ['Cool pudina, loud crunch', 'Mint that does not stay quiet', 'Pudina, but make it crunchy'],
    'peri peri': ['Peri-peri with a proper kick', 'Spicy enough to start a story', 'Heat first, then one more piece'],
    'himalayan salt': ['Salt, crunch, silence, repeat', 'Simple salt, serious crunch', 'Pink salt, loud snap'],
    'salt pepper': ['Salt says hello, pepper says wait', 'Black pepper with an attitude', 'Two old friends, one loud snack'],
    'cream onion': ['Creamy, oniony, gone', 'Cream, onion and no patience', 'The flavour you hide from others'],
    chocolate: ['Chocolate, but it crunches', 'For the sweet tooth and the loud tooth', 'Dessert that makes a noise'],
    other: ['Every piece has something to say', 'Small round pieces, big round noise', 'Blink and the bowl is empty'],
  },
  festivals: {
    'new-year': ['Happy New Year', 'Happy New Year from all of us at {b}.', ['May the year ahead be loud, warm and full of good company.'], 'Here is to a crunchy year'],
    'makar-sankranti': ['Happy Makar Sankranti', 'Happy Makar Sankranti from all of us at {b}.', ['Kites up, til laddoos out, everyone on the terrace.'], 'See you on the terrace'],
    pongal: ['Happy Pongal', 'Happy Pongal from all of us at {b}.', ['Wishing your home warmth, plenty and a table full of people.'], 'Warm wishes to your home'],
    'republic-day': ['Happy Republic Day', 'Happy Republic Day from all of us at {b}.', ['Wishing you a proud and happy day with the people you love.'], 'With pride, from our family'],
    'id-ul-fitr': ['Eid Mubarak', 'Eid Mubarak from all of us at {b}.', ['Wishing you a day of open doors, full plates and good company.'], 'Warm wishes to your home'],
    holi: ['Happy Holi', 'Happy Holi from all of us at {b}.', ['Play with colour, look after each other and keep the snacks dry.'], 'Colours first, snacks after'],
    vaisakhi: ['Happy Vaisakhi', 'Happy Vaisakhi from all of us at {b}.', ['Wishing you music, dancing and a full table.'], 'Warm wishes to your home'],
    'independence-day': ['Happy Independence Day', 'Happy Independence Day from all of us at {b}.', ['Wishing you a proud and happy day with the people you love.'], 'With pride, from our family'],
    'raksha-bandhan': ['Happy Raksha Bandhan', 'Happy Raksha Bandhan from all of us at {b}.', ['For the one who stole your snacks and still has your back.'], 'For the one who stole your snacks'],
    janmashtami: ['Happy Janmashtami', 'Happy Janmashtami from all of us at {b}.', ['Wishing your home music, joy and togetherness.'], 'Warm wishes to your home'],
    'ganesh-chaturthi': ['Happy Ganesh Chaturthi', 'Happy Ganesh Chaturthi from all of us at {b}.', ['Wishing your home joy, music and many visitors.'], 'Warm wishes to your home'],
    onam: ['Happy Onam', 'Happy Onam from all of us at {b}.', ['Wishing you flowers at the door and everyone at the table.'], 'Warm wishes to your home'],
    dussehra: ['Happy Dussehra', 'Happy Dussehra from all of us at {b}.', ['Wishing you a bright day with the people you love.'], 'Warm wishes to your home'],
    diwali: ['Happy Diwali', 'Happy Diwali from all of us at {b}.', ['May your home be bright, your evenings long and your guests hungry.'], 'Light the lamps, call everyone'],
    'bhai-dooj': ['Happy Bhai Dooj', 'Happy Bhai Dooj from all of us at {b}.', ['For the one you argue with and never stop feeding.'], 'For the one you fight with most'],
    'guru-nanak-jayanti': ['Happy Gurpurab', 'Happy Gurpurab from all of us at {b}.', ['Wishing your home peace, kindness and togetherness.'], 'Warm wishes to your home'],
    christmas: ['Merry Christmas', 'Merry Christmas from all of us at {b}.', ['Wishing you lights, songs and a table full of people.'], 'Warm wishes to your home'],
  },
}

const hinglish = {
  moments: {
    crunch: {
      hooks: ['Group chat se bhi loud', 'Bas ek hi khaoge?', 'Ek mutthi? Mazaak hai', 'Pehle crunch, phir baat'],
      openers: ['Pack kholo, awaaz khud aa jayegi.', 'Kis kis ko yeh photo sunai de rahi hai?', '2 awaazein jo dil jeet leti hain: pack khulna aur pehla crunch.', 'Kuch snacks chup rehte hain. Yeh nahi.'],
      lines: ['Photo bhi awaaz kar rahi hai', 'Sab palat ke dekhenge'],
      when: ['Jab kamra zyada hi shaant ho', 'Library mein mat kholna'],
      bodies: ['{p} ka ek hi kaam hai, aur woh awaaz ke saath hota hai.', '{p} bowl mein daalo aur dekho kitni der tikta hai.'],
    },
    sharing: {
      hooks: ['Share karna zaroori nahi', 'Bowl kisne khatam kiya?', '4 haath, ek bowl', 'Mera hai. Yeh bhi mera.'],
      openers: ['Duniya mein do tarah ke log hain: baantne wale aur pack chhupane wale.', 'Kisne khatam kiya? Sab chup hain.', '4 log, ek pack. Ab dosti ka test hai.', 'Kisi ne zyada liya hai. Bowl sab jaanta hai.'],
      lines: ['Haath daalne se pehle poocho', 'Bowl sab yaad rakhta hai'],
      when: ['Un doston ke liye jo bolte hain bhookh nahi', 'Table ke beech mein rakhna'],
      bodies: ['{p} beech mein, haath har taraf se.', '{p} kholo aur pata chalega dost kaun hai.'],
    },
    midnight: {
      hooks: ['Raat 11 baje ki chori', 'Neend nahi aa rahi?', 'Dabe paon kitchen tak', 'Ghar shaant, snack loud'],
      openers: ['11 baje. Ghar so gaya, pack nahi.', 'Aur kaun kitchen ka darwaza dheere se kholta hai?', 'Raat ke crunch ki ek hi dikkat hai: sabko sunai deta hai.', 'Aakhri episode ko hamesha snack chahiye.'],
      lines: ['Dheere chabao, agar ho sake', 'Kisi ko pata nahi chalega'],
      when: ['Aakhri episode ke baad, agle se pehle', 'Jab fridge ne dhokha de diya ho'],
      bodies: ['{p} sabse neeche wali shelf par rakho. Light jalani nahi padegi.', '{p} us time ke liye jab dinner kal ki baat lage.'],
    },
    movie: {
      hooks: ['Movie night ka hero', 'Kaunsi film, kaunsa flavour?', 'Play. Crunch. Repeat.', '3 ghante, ek bowl'],
      openers: ['Play dabao. Bowl aage badhao.', 'Tumhari watchlist mein kya hai?', '2 ghante ki film, 5 minute ka snack. Har baar.', 'Trailer khatam, aadha bowl bhi khatam.'],
      lines: ['Interval se pehle gayab', 'Background score se loud'],
      when: ['Title aane se pehle khol lena', 'Us film ke liye jo zubaani yaad hai'],
      bodies: ['{p} remote ke paas rakho, taiyaari poori.', '{p}, sofa, aur koi story nahi poochega.'],
    },
    match: {
      hooks: ['Match hai toh crunch hai', 'Tumhari team kaunsi hai?', '6 ball, 6 piece', 'Aakhri over, aakhri mutthi'],
      openers: ['Match ke din bowl sabse pehle khaali hota hai.', 'Kaunsi team sabse zyada tension deti hai?', '1 ball baaki, ek mutthi baaki.', 'Tension mein khaane wale samajh gaye honge.'],
      lines: ['Unke liye jo baith nahi sakte', 'Tension mein haath ko kaam do'],
      when: ['Toss par khol lena', 'Aakhri over ke liye thoda bachana'],
      bodies: ['{p} score se bhi tez ghoomta hai.', 'Match phanse toh {p} paas rakhna.'],
    },
    chai: {
      hooks: ['Chai ne bulaya hai', 'Chai ke saath kya?', '5 baje ka plan', 'Chai ko mila saathi'],
      openers: ['Chai chadh gayi hai. Aage tum jaante ho.', 'Chai ke saath kya? Jawab yeh raha.', '5 baje. Chai garam. Phone side mein.', 'Ek hoti hai chai, aur ek hoti hai kuch crunchy ke saath chai.'],
      lines: ['Biscuit thode pareshaan hain', 'Dubana nahi, bas crunch'],
      when: ['Ketli bole tab kholna', 'Doosre cup ke liye bhi'],
      bodies: ['Cup ke paas {p}, aur shaam thodi dheemi.', 'Chai daalo, {p} kholo aur aaram se baitho.'],
    },
    desk: {
      hooks: ['Drawer mein yeh rakho', 'Tumhare drawer mein kya hai?', '4 baje. Drawer. Crunch.', 'Pehle mute karo'],
      openers: ['Meeting email ho sakti thi. Snack nahi.', 'Apne desk drawer mein kya rakhte ho?', '4 baje. Meeting abhi bhi chal rahi hai.', 'Call par kha rahe ho toh pehle mute karo.'],
      lines: ['Abhi crunch, reply baad mein', 'Colleagues khud aa jayenge'],
      when: ['Lunch ke baad wale slow ghante mein', 'Do meetings ke beech'],
      bodies: ['{p} desk par rakho, achanak bahut dost ban jayenge.', '{p} email ka reply nahi karta. Isiliye pasand hai.'],
    },
    train: {
      hooks: ['Window seat, crunchy snack', 'Kitni der aur?', '3 cheezein: bag, ticket, yeh', 'Train ke liye ek pack'],
      openers: ['Window seat pakki. Snack pack.', 'Train ke safar mein kya zaroor rakhte ho?', '3 cheezein: ticket, charger, yeh.', 'Saamne wali berth bhi maangegi.'],
      lines: ['Purane gaanon ke saath jamta hai', 'Saamne wali berth dekh rahi hai'],
      when: ['Pehle station ke baad kholna', 'Jab network chala jaye'],
      bodies: ['{p} bag mein sabse upar rakhna, neeche nahi.', '{p} aur window seat. Safar aaram se kate.'],
    },
    study: {
      hooks: ['Notes khule, pack khula', 'Kitne page bache?', '1 page, 1 piece', 'Break time ho gaya'],
      openers: ['Notes khule hain. Pack bhi.', 'Kitne page bache hain? Mat gino.', '1 chapter, ek mutthi. Yahi rule hai.', 'Break aisa lo jo sunai de.'],
      lines: ['Highlighter snack nahi hota', 'Syllabus ek minute ruk sakta hai'],
      when: ['Us break ke liye jo khud se promise kiya', 'Jab page tumhe dekhne lage'],
      bodies: ['{p} notes ke paas rakho aur apna break lo.', '{p} chapter khatam nahi karega. Saath zaroor baithega.'],
    },
    guests: {
      hooks: ['Kholo, daalo, muskurao', 'Mehmaan aa gaye?', '2 minute mein serve', 'Ghanti baj gayi'],
      openers: ['Kholo, daalo, aur bolo pehle se plan tha.', 'Mehmaan aa gaye. Kitchen mein kya hai?', '2 minute, ek bowl, no tension.', 'Sirf baaton ke liye koi nahi aata.'],
      lines: ['Lagta planned hai. Tha nahi.', 'Pehle bowl bolta hai'],
      when: ['Achanak aane walon ke liye ek pack', 'Chai banne tak serve kar do'],
      bodies: ['{p} apne acche wale bowl mein daalo aur tareef lo.', 'Table par {p}, aur baatein khud shuru.'],
    },
    rain: {
      hooks: ['Baarish, chai, crunch', 'Tumhare yahan baarish hai?', '2 cup aur ek badal', 'Khidki bula rahi hai'],
      openers: ['Mitti ki khushboo aayi aur kisi ne snack maanga.', 'Tumhare yahan bhi baarish hai kya?', '2 cup chai, ek khidki, koi plan nahi.', 'Bahar baarish, andar crunch.'],
      lines: ['Aaj pakode ko chhutti', 'Chhata baad mein'],
      when: ['Pehli boond par kholna', 'Un shaamon ke liye jab koi bahar na jaye'],
      bodies: ['{p}, khidki, aur kahin jaana nahi.', 'Baarish shuru hui aur {p} pehle se table par.'],
    },
    weekend: {
      hooks: ['Weekend ka plan: yeh', 'Weekend ka kya plan hai?', '2 din, bahut snacks', 'Kuch mat karo, zor se'],
      openers: ['Weekend plan: sofa, bowl, bas.', 'Aaj ka kya plan hai? Hamara crunchy hai.', '2 din, aur kuch na karne ka poora plan.', 'Alarm aaram par hai. Hum bhi.'],
      lines: ['Koi agenda nahi. Bas crunch.', 'Sofa bhi raazi hai'],
      when: ['Do neendon ke beech kholna', 'Late nashte se late lunch tak'],
      bodies: ['{p} aur bina calendar wala din.', 'Jahan tum baitho, {p} ka bowl wahin.'],
    },
    bowl: {
      hooks: ['Pehle bowl, phir sawaal', 'Bowl ya seedha pack se?', '3 tareeke se khao', 'Chaat ko chahiye taj'],
      openers: ['Ek baar chaat par daal ke dekho.', 'Tum kaise khaate ho: bowl se ya pack se?', '3 tareeke: bowl mein, chaat par, seedha pack se.', 'Kuch log bowl mein daalte hain. Kuch log sacche hain.'],
      lines: ['Chaat par, soup mein ya akela', 'Seedha pack se bhi chalega'],
      when: ['Sabse aakhir mein daalna', 'Jis bowl ko thoda shor chahiye'],
      bodies: ['Shaam ki chaat par serve karne se theek pehle {p} daalo.', '{p} bowl mein daalo, ya bowl rehne do. Hum nahi batayenge.'],
    },
    gifting: {
      hooks: ['Khaali haath mat jaana', 'Yeh pack kiska hai?', '1 unke liye, 1 apne liye', 'Chhota sa crunchy hello'],
      openers: ['Chhota gift, jise tareekh ka intezaar nahi.', 'Aakhri pack kise doge?', '1 pack unke liye, 1 raaste ke liye.', 'Kisi ke ghar khaali haath mat jaana. Sab dekhte hain.'],
      lines: ['Chhota gift, bada shor', 'Wrapping apni marzi'],
      when: ['Us padosi ke liye jo parcel rakhta hai', 'Us dost ke liye jo hamesha kuch laata hai'],
      bodies: ['{p} saath le jao aur dekho pehle kaun kholta hai.', '{p} hello bol deta hai, forward message ki zaroorat nahi.'],
    },
  },
  ctas: ['Snack partner ko bulao', 'Snack time ke liye save', 'Apna flavour batao', 'Dost ko bhejo', 'Flavour chuno', 'Aakhri piece kiska?'],
  asks: ['Usko tag karo jo sabse pehle khatam karega.', 'Batao: bowl ya seedha pack se?', 'Tumhara flavour kaunsa hai?', 'Agle snack run ke liye save kar lo.', 'Usko bhejo jo tumhe ek snack khilane wala tha.', 'Kiske saath share karoge?'],
  flavours: {
    mint: ['Thanda pudina, loud crunch', 'Pudina jo chup nahi rehta', 'Pudina, magar crunchy'],
    'peri peri': ['Peri-peri, poore josh mein', 'Itna teekha ki kahani ban jaye', 'Pehle teekha, phir ek aur'],
    'himalayan salt': ['Namak, crunch, chup, phir se', 'Seedha namak, seedha crunch', 'Pink salt, loud snap'],
    'salt pepper': ['Namak bole hello, mirch bole ruko', 'Kaali mirch ka attitude', 'Do purane dost, ek loud snack'],
    'cream onion': ['Creamy, oniony, gayab', 'Cream, onion aur zero sabr', 'Jo flavour sabse chhupate ho'],
    chocolate: ['Chocolate, magar crunch ke saath', 'Meethe ke shaukeen, awaaz ke bhi', 'Dessert jo shor karta hai'],
    other: ['Har piece kuch bolta hai', 'Chhote gol piece, bada gol shor', 'Palak jhapki, bowl khaali'],
  },
  festivals: {
    'new-year': ['Happy New Year', '{b} parivaar ki taraf se Happy New Year.', ['Naya saal hansi, shor aur apnon se bhara ho.'], 'Saal crunchy rahe'],
    'makar-sankranti': ['Happy Makar Sankranti', '{b} parivaar ki taraf se Happy Makar Sankranti.', ['Patang upar, til ke laddoo bahar, sab chhat par.'], 'Chhat par milte hain'],
    pongal: ['Happy Pongal', '{b} parivaar ki taraf se Happy Pongal.', ['Aapke ghar mein khushi aur table par sab log hon.'], 'Aapke ghar ko shubhkamnayein'],
    'republic-day': ['Happy Republic Day', '{b} parivaar ki taraf se Happy Republic Day.', ['Apnon ke saath garv aur khushi ka din mubarak.'], 'Garv ke saath, hamare parivaar se'],
    'id-ul-fitr': ['Eid Mubarak', '{b} parivaar ki taraf se Eid Mubarak.', ['Khule darwaze, bhari plates aur apnon ka saath mubarak.'], 'Aapke ghar ko dher saari duaein'],
    holi: ['Happy Holi', '{b} parivaar ki taraf se Happy Holi.', ['Rang khelo, ek doosre ka khayal rakho, aur snacks sookhe rakho.'], 'Pehle rang, phir snacks'],
    vaisakhi: ['Happy Vaisakhi', '{b} parivaar ki taraf se Happy Vaisakhi.', ['Dhol, bhangra aur bhari table mubarak.'], 'Aapke ghar ko shubhkamnayein'],
    'independence-day': ['Happy Independence Day', '{b} parivaar ki taraf se Happy Independence Day.', ['Apnon ke saath garv aur khushi ka din mubarak.'], 'Garv ke saath, hamare parivaar se'],
    'raksha-bandhan': ['Happy Raksha Bandhan', '{b} parivaar ki taraf se Happy Raksha Bandhan.', ['Uske liye jo snacks churata hai aur saath bhi deta hai.'], 'Snacks churane wale ke liye'],
    janmashtami: ['Happy Janmashtami', '{b} parivaar ki taraf se Happy Janmashtami.', ['Aapke ghar mein sangeet, khushi aur saath bana rahe.'], 'Aapke ghar ko shubhkamnayein'],
    'ganesh-chaturthi': ['Ganpati Bappa Morya', '{b} parivaar ki taraf se Happy Ganesh Chaturthi.', ['Aapke ghar mein khushi, sangeet aur mehmaan bane rahein.'], 'Aapke ghar ko shubhkamnayein'],
    onam: ['Happy Onam', '{b} parivaar ki taraf se Happy Onam.', ['Darwaze par phool aur table par sab log mubarak.'], 'Aapke ghar ko shubhkamnayein'],
    dussehra: ['Happy Dussehra', '{b} parivaar ki taraf se Happy Dussehra.', ['Apnon ke saath ek roshan din mubarak.'], 'Aapke ghar ko shubhkamnayein'],
    diwali: ['Happy Diwali', '{b} parivaar ki taraf se Happy Diwali.', ['Ghar roshan, shaamein lambi aur mehmaan bhookhe rahein.'], 'Diye jalao, sabko bulao'],
    'bhai-dooj': ['Happy Bhai Dooj', '{b} parivaar ki taraf se Happy Bhai Dooj.', ['Uske liye jisse ladte bhi ho aur khilate bhi ho.'], 'Sabse zyada ladne wale ke liye'],
    'guru-nanak-jayanti': ['Happy Gurpurab', '{b} parivaar ki taraf se Happy Gurpurab.', ['Aapke ghar mein shaanti, daya aur saath bana rahe.'], 'Aapke ghar ko shubhkamnayein'],
    christmas: ['Merry Christmas', '{b} parivaar ki taraf se Merry Christmas.', ['Roshni, gaane aur bhari table mubarak.'], 'Aapke ghar ko shubhkamnayein'],
  },
}

const hindi = {
  moments: {
    crunch: {
      hooks: ['ग्रुप चैट से भी तेज़', 'बस एक ही खाओगे?', '1 मुट्ठी? मज़ाक है', 'पहले क्रंच, फिर बात'],
      openers: ['पैक खोलो, आवाज़ ख़ुद आ जाएगी।', 'किस-किस को यह फ़ोटो सुनाई दे रही है?', '2 आवाज़ें जो दिल जीत लेती हैं: पैक खुलना और पहला क्रंच।', 'कुछ स्नैक्स चुप रहते हैं। यह नहीं।'],
      lines: ['फ़ोटो भी आवाज़ कर रही है', 'सब पलटकर देखेंगे'],
      when: ['जब कमरा ज़्यादा ही शांत हो', 'लाइब्रेरी में मत खोलना'],
      bodies: ['{p} का एक ही काम है, और वह आवाज़ के साथ होता है।', '{p} कटोरे में डालो और देखो कितनी देर टिकता है।'],
    },
    sharing: {
      hooks: ['बाँटना ज़रूरी नहीं', 'कटोरा किसने ख़त्म किया?', '4 हाथ, एक कटोरा', 'मेरा है। यह भी मेरा।'],
      openers: ['दुनिया में दो तरह के लोग हैं: बाँटने वाले और पैक छुपाने वाले।', 'किसने ख़त्म किया? सब चुप हैं।', '4 लोग, एक पैक। अब दोस्ती की परीक्षा है।', 'किसी ने ज़्यादा लिया है। कटोरा सब जानता है।'],
      lines: ['हाथ डालने से पहले पूछो', 'कटोरा सब याद रखता है'],
      when: ['उन दोस्तों के लिए जो कहते हैं भूख नहीं', 'मेज़ के बीच में रखना'],
      bodies: ['{p} बीच में, हाथ हर तरफ़ से।', '{p} खोलो और पता चलेगा दोस्त कौन है।'],
    },
    midnight: {
      hooks: ['रात 11 बजे की चोरी', 'नींद नहीं आ रही?', 'दबे पाँव रसोई तक', 'घर शांत, स्नैक नहीं'],
      openers: ['11 बजे। घर सो गया, पैक नहीं।', 'और कौन रसोई का दरवाज़ा धीरे से खोलता है?', 'रात के क्रंच की एक ही दिक़्क़त है: सबको सुनाई देता है।', 'आख़िरी एपिसोड को हमेशा स्नैक चाहिए।'],
      lines: ['धीरे चबाओ, अगर हो सके', 'किसी को पता नहीं चलेगा'],
      when: ['आख़िरी एपिसोड के बाद, अगले से पहले', 'जब फ्रिज ने धोखा दे दिया हो'],
      bodies: ['{p} सबसे नीचे वाली शेल्फ़ पर रखो। बत्ती जलानी नहीं पड़ेगी।', '{p} उस वक़्त के लिए जब रात का खाना कल की बात लगे।'],
    },
    movie: {
      hooks: ['फ़िल्म नाइट का हीरो', 'कौन सी फ़िल्म देखोगे?', '3 घंटे, एक कटोरा', 'प्ले। क्रंच। फिर से।'],
      openers: ['प्ले दबाओ। कटोरा आगे बढ़ाओ।', 'आज की फ़िल्म कौन सी है?', '2 घंटे की फ़िल्म, 5 मिनट का स्नैक। हर बार।', 'ट्रेलर ख़त्म, आधा कटोरा भी ख़त्म।'],
      lines: ['इंटरवल से पहले ग़ायब', 'बैकग्राउंड म्यूज़िक से तेज़'],
      when: ['टाइटल आने से पहले खोल लेना', 'उस फ़िल्म के लिए जो ज़ुबानी याद है'],
      bodies: ['{p} रिमोट के पास रखो, तैयारी पूरी।', '{p}, सोफ़ा, और कोई कहानी नहीं पूछेगा।'],
    },
    match: {
      hooks: ['मैच है तो क्रंच है', 'आपकी टीम कौन सी है?', '6 गेंद, 6 टुकड़े', 'आख़िरी ओवर, आख़िरी मुट्ठी'],
      openers: ['मैच के दिन कटोरा सबसे पहले ख़ाली होता है।', 'कौन सी टीम सबसे ज़्यादा टेंशन देती है?', '1 गेंद बाक़ी, एक मुट्ठी बाक़ी।', 'टेंशन में खाने वाले समझ गए होंगे।'],
      lines: ['उनके लिए जो बैठ नहीं सकते', 'टेंशन में हाथ को काम दो'],
      when: ['टॉस पर खोल लेना', 'आख़िरी ओवर के लिए थोड़ा बचाना'],
      bodies: ['{p} स्कोर से भी तेज़ घूमता है।', 'मैच फँसे तो {p} पास रखना।'],
    },
    chai: {
      hooks: ['चाय ने बुलाया है', 'चाय के साथ क्या?', '5 बजे का प्लान', 'चाय को मिला साथी'],
      openers: ['चाय चढ़ गई है। आगे आप जानते हैं।', 'चाय के साथ क्या? जवाब यह रहा।', '5 बजे। चाय गरम। फ़ोन किनारे।', 'एक होती है चाय, और एक होती है कुछ कुरकुरे के साथ चाय।'],
      lines: ['बिस्कुट थोड़े परेशान हैं', 'डुबोना नहीं, बस क्रंच'],
      when: ['केतली बोले तब खोलना', 'दूसरे कप के लिए भी'],
      bodies: ['कप के पास {p}, और शाम थोड़ी धीमी।', 'चाय डालो, {p} खोलो और आराम से बैठो।'],
    },
    desk: {
      hooks: ['दराज़ में यह रखो', 'आपकी दराज़ में क्या है?', '4 बजे। दराज़। क्रंच।', 'पहले म्यूट करो'],
      openers: ['मीटिंग ईमेल हो सकती थी। स्नैक नहीं।', 'अपनी डेस्क की दराज़ में क्या रखते हो?', '4 बजे। मीटिंग अभी भी चल रही है।', 'कॉल पर खा रहे हो तो पहले म्यूट करो।'],
      lines: ['अभी क्रंच, जवाब बाद में', 'साथी ख़ुद आ जाएँगे'],
      when: ['लंच के बाद वाले धीमे घंटे में', 'दो मीटिंग के बीच'],
      bodies: ['{p} डेस्क पर रखो, अचानक बहुत दोस्त बन जाएँगे।', '{p} ईमेल का जवाब नहीं देता। इसीलिए पसंद है।'],
    },
    train: {
      hooks: ['खिड़की वाली सीट और यह', 'और कितनी देर?', '3 चीज़ें: बैग, टिकट, यह', 'ट्रेन के लिए एक पैक'],
      openers: ['खिड़की वाली सीट पक्की। स्नैक पैक।', 'ट्रेन के सफ़र में क्या ज़रूर रखते हो?', '3 चीज़ें: टिकट, चार्जर, यह।', 'सामने वाली बर्थ भी माँगेगी।'],
      lines: ['पुराने गानों के साथ जमता है', 'सामने वाली बर्थ देख रही है'],
      when: ['पहले स्टेशन के बाद खोलना', 'जब नेटवर्क चला जाए'],
      bodies: ['{p} बैग में सबसे ऊपर रखना, नीचे नहीं।', '{p} और खिड़की वाली सीट। सफ़र आराम से कटे।'],
    },
    study: {
      hooks: ['नोट्स खुले, पैक खुला', 'कितने पन्ने बचे?', '1 पन्ना, 1 टुकड़ा', 'ब्रेक का टाइम हो गया'],
      openers: ['नोट्स खुले हैं। पैक भी।', 'कितने पन्ने बचे हैं? मत गिनो।', '1 चैप्टर, एक मुट्ठी। यही नियम है।', 'ब्रेक ऐसा लो जो सुनाई दे।'],
      lines: ['हाइलाइटर स्नैक नहीं होता', 'सिलेबस एक मिनट रुक सकता है'],
      when: ['उस ब्रेक के लिए जो ख़ुद से तय किया था', 'जब पन्ना आपको देखने लगे'],
      bodies: ['{p} नोट्स के पास रखो और अपना ब्रेक लो।', '{p} चैप्टर ख़त्म नहीं करेगा। साथ ज़रूर बैठेगा।'],
    },
    guests: {
      hooks: ['खोलो, डालो, मुस्कुराओ', 'मेहमान आ गए?', '2 मिनट में परोसो', 'घंटी बज गई'],
      openers: ['खोलो, डालो, और कहो पहले से प्लान था।', 'मेहमान आ गए। रसोई में क्या है?', '2 मिनट, एक कटोरा, कोई टेंशन नहीं।', 'सिर्फ़ बातों के लिए कोई नहीं आता।'],
      lines: ['लगता है प्लान था। था नहीं।', 'पहले कटोरा बोलता है'],
      when: ['अचानक आने वालों के लिए एक पैक', 'चाय बनने तक परोस दो'],
      bodies: ['{p} अपने अच्छे वाले कटोरे में डालो और तारीफ़ लो।', 'मेज़ पर {p}, और बातें ख़ुद शुरू।'],
    },
    rain: {
      hooks: ['बारिश, चाय, क्रंच', 'आपके यहाँ बारिश है?', '2 कप और एक बादल', 'खिड़की बुला रही है'],
      openers: ['मिट्टी की ख़ुशबू आई और किसी ने स्नैक माँगा।', 'आपके यहाँ भी बारिश है क्या?', '2 कप चाय, एक खिड़की, कोई प्लान नहीं।', 'बाहर बारिश, अंदर क्रंच।'],
      lines: ['आज पकौड़ों की छुट्टी', 'छाता बाद में'],
      when: ['पहली बूँद पर खोलना', 'उन शामों के लिए जब कोई बाहर न जाए'],
      bodies: ['{p}, खिड़की, और कहीं जाना नहीं।', 'बारिश शुरू हुई और {p} पहले से मेज़ पर।'],
    },
    weekend: {
      hooks: ['वीकेंड का प्लान: यह', 'वीकेंड का क्या प्लान है?', '2 दिन, बहुत स्नैक्स', 'कुछ मत करो, ज़ोर से'],
      openers: ['वीकेंड प्लान: सोफ़ा, कटोरा, बस।', 'आज का क्या प्लान है? हमारा कुरकुरा है।', '2 दिन, और कुछ न करने का पूरा प्लान।', 'अलार्म आराम पर है। हम भी।'],
      lines: ['कोई एजेंडा नहीं। बस क्रंच।', 'सोफ़ा भी राज़ी है'],
      when: ['दो नींदों के बीच खोलना', 'देर के नाश्ते से देर के लंच तक'],
      bodies: ['{p} और बिना कैलेंडर वाला दिन।', 'जहाँ आप बैठो, {p} का कटोरा वहीं।'],
    },
    bowl: {
      hooks: ['पहले कटोरा, फिर सवाल', 'कटोरा या सीधा पैक से?', '3 तरीक़ों से खाओ', 'चाट को चाहिए ताज'],
      openers: ['एक बार चाट पर डालकर देखो।', 'आप कैसे खाते हो: कटोरे से या पैक से?', '3 तरीक़े: कटोरे में, चाट पर, सीधा पैक से।', 'कुछ लोग कटोरे में डालते हैं। कुछ लोग सच्चे हैं।'],
      lines: ['चाट पर, सूप में या अकेला', 'सीधा पैक से भी चलेगा'],
      when: ['सबसे आख़िर में डालना', 'जिस कटोरे को थोड़ा शोर चाहिए'],
      bodies: ['शाम की चाट पर परोसने से ठीक पहले {p} डालो।', '{p} कटोरे में डालो, या कटोरा रहने दो। हम नहीं बताएँगे।'],
    },
    gifting: {
      hooks: ['ख़ाली हाथ मत जाना', 'यह पैक किसका है?', '1 उनके लिए, 1 अपने लिए', 'छोटा सा कुरकुरा हैलो'],
      openers: ['छोटा तोहफ़ा, जिसे तारीख़ का इंतज़ार नहीं।', 'आख़िरी पैक किसे दोगे?', '1 पैक उनके लिए, 1 रास्ते के लिए।', 'किसी के घर ख़ाली हाथ मत जाना। सब देखते हैं।'],
      lines: ['छोटा तोहफ़ा, बड़ा शोर', 'रैपिंग आपकी मर्ज़ी'],
      when: ['उस पड़ोसी के लिए जो पार्सल रखता है', 'उस दोस्त के लिए जो हमेशा कुछ लाता है'],
      bodies: ['{p} साथ ले जाओ और देखो पहले कौन खोलता है।', '{p} हैलो बोल देता है, मैसेज फ़ॉरवर्ड नहीं करना पड़ता।'],
    },
  },
  ctas: ['दोस्त को टैग करो', 'स्नैक टाइम के लिए सेव', 'अपना फ़्लेवर बताओ', 'किसी को भेजो', 'फ़्लेवर चुनो', 'आख़िरी टुकड़ा किसका?'],
  asks: ['उसे टैग करो जो सबसे पहले ख़त्म करेगा।', 'बताओ: कटोरा या सीधा पैक से?', 'आपका फ़्लेवर कौन सा है?', 'अगली बार के लिए सेव कर लो।', 'उसे भेजो जो आपको एक स्नैक खिलाने वाला था।', 'किसके साथ बाँटोगे?'],
  flavours: {
    mint: ['ठंडा पुदीना, तेज़ क्रंच', 'पुदीना जो चुप नहीं रहता', 'पुदीना, मगर कुरकुरा'],
    'peri peri': ['पेरी पेरी, पूरे जोश में', 'इतना तीखा कि कहानी बन जाए', 'पहले तीखा, फिर एक और'],
    'himalayan salt': ['नमक, क्रंच, चुप, फिर से', 'सीधा नमक, सीधा क्रंच', 'गुलाबी नमक, तेज़ आवाज़'],
    'salt pepper': ['नमक बोले हैलो, मिर्च बोले रुको', 'काली मिर्च का अंदाज़', 'दो पुराने दोस्त, एक स्नैक'],
    'cream onion': ['क्रीमी, प्याज़ वाला, ग़ायब', 'क्रीम, प्याज़ और ज़रा भी सब्र नहीं', 'जो फ़्लेवर सबसे छुपाते हो'],
    chocolate: ['चॉकलेट, मगर क्रंच के साथ', 'मीठे के शौक़ीन, आवाज़ के भी', 'मिठाई जो शोर करती है'],
    other: ['हर टुकड़ा कुछ बोलता है', 'छोटे गोल टुकड़े, बड़ा गोल शोर', 'पलक झपकी, कटोरा ख़ाली'],
  },
  festivals: {
    'new-year': ['नया साल मुबारक', '{b} परिवार की तरफ़ से नया साल मुबारक।', ['नया साल हँसी, शोर और अपनों से भरा हो।'], 'साल कुरकुरा रहे'],
    'makar-sankranti': ['शुभ मकर संक्रांति', '{b} परिवार की तरफ़ से शुभ मकर संक्रांति।', ['पतंग ऊपर, तिल के लड्डू बाहर, सब छत पर।'], 'छत पर मिलते हैं'],
    pongal: ['पोंगल की शुभकामनाएँ', '{b} परिवार की तरफ़ से पोंगल की शुभकामनाएँ।', ['आपके घर में ख़ुशी और मेज़ पर सब लोग हों।'], 'आपके घर को शुभकामनाएँ'],
    'republic-day': ['गणतंत्र दिवस मुबारक', '{b} परिवार की तरफ़ से गणतंत्र दिवस की शुभकामनाएँ।', ['अपनों के साथ गर्व और ख़ुशी का दिन मुबारक।'], 'गर्व के साथ, हमारे परिवार से'],
    'id-ul-fitr': ['ईद मुबारक', '{b} परिवार की तरफ़ से ईद मुबारक।', ['खुले दरवाज़े, भरी थालियाँ और अपनों का साथ मुबारक।'], 'आपके घर को ढेर सारी दुआएँ'],
    holi: ['होली मुबारक', '{b} परिवार की तरफ़ से होली मुबारक।', ['रंग खेलो, एक-दूसरे का ख़याल रखो, और स्नैक्स सूखे रखो।'], 'पहले रंग, फिर स्नैक्स'],
    vaisakhi: ['बैसाखी मुबारक', '{b} परिवार की तरफ़ से बैसाखी मुबारक।', ['ढोल, भांगड़ा और भरी मेज़ मुबारक।'], 'आपके घर को शुभकामनाएँ'],
    'independence-day': ['स्वतंत्रता दिवस मुबारक', '{b} परिवार की तरफ़ से स्वतंत्रता दिवस की शुभकामनाएँ।', ['अपनों के साथ गर्व और ख़ुशी का दिन मुबारक।'], 'गर्व के साथ, हमारे परिवार से'],
    'raksha-bandhan': ['रक्षाबंधन मुबारक', '{b} परिवार की तरफ़ से रक्षाबंधन की शुभकामनाएँ।', ['उसके लिए जो स्नैक्स चुराता है और साथ भी देता है।'], 'स्नैक्स चुराने वाले के लिए'],
    janmashtami: ['शुभ जन्माष्टमी', '{b} परिवार की तरफ़ से शुभ जन्माष्टमी।', ['आपके घर में संगीत, ख़ुशी और साथ बना रहे।'], 'आपके घर को शुभकामनाएँ'],
    'ganesh-chaturthi': ['गणपति बप्पा मोरया', '{b} परिवार की तरफ़ से गणेश चतुर्थी की शुभकामनाएँ।', ['आपके घर में ख़ुशी, संगीत और मेहमान बने रहें।'], 'आपके घर को शुभकामनाएँ'],
    onam: ['ओणम की शुभकामनाएँ', '{b} परिवार की तरफ़ से ओणम की शुभकामनाएँ।', ['दरवाज़े पर फूल और मेज़ पर सब लोग मुबारक।'], 'आपके घर को शुभकामनाएँ'],
    dussehra: ['दशहरा मुबारक', '{b} परिवार की तरफ़ से दशहरे की शुभकामनाएँ।', ['अपनों के साथ एक रोशन दिन मुबारक।'], 'आपके घर को शुभकामनाएँ'],
    diwali: ['शुभ दीपावली', '{b} परिवार की तरफ़ से शुभ दीपावली।', ['घर रोशन, शामें लंबी और मेहमान भूखे रहें।'], 'दीये जलाओ, सबको बुलाओ'],
    'bhai-dooj': ['भाई दूज मुबारक', '{b} परिवार की तरफ़ से भाई दूज की शुभकामनाएँ।', ['उसके लिए जिससे लड़ते भी हो और खिलाते भी हो।'], 'सबसे ज़्यादा लड़ने वाले के लिए'],
    'guru-nanak-jayanti': ['गुरपुरब की बधाई', '{b} परिवार की तरफ़ से गुरपुरब की लख-लख बधाई।', ['आपके घर में शांति, दया और साथ बना रहे।'], 'आपके घर को शुभकामनाएँ'],
    christmas: ['मेरी क्रिसमस', '{b} परिवार की तरफ़ से मेरी क्रिसमस।', ['रोशनी, गाने और भरी मेज़ मुबारक।'], 'आपके घर को शुभकामनाएँ'],
  },
}

export const LINES = { english, hinglish, hindi }

// The rest of the lines, one a row, in lines/<language>.txt: "# moment", then h on the picture, o first line,
// b text, l and w for slides 2 and 3. Festivals have one text a year, so that no greeting is ever posted twice.
const ROLE = { h: 'hooks', o: 'openers', b: 'bodies', l: 'lines', w: 'when' }
for (const [language, L] of Object.entries(LINES)) {
  let put
  for (const row of readFileSync(new URL(`./lines/${language}.txt`, import.meta.url), 'utf8').split('\n').filter(Boolean)) {
    if (row.startsWith('# ')) {
      const [, what, name] = /^# (\S+) ?(.*)$/.exec(row)
      const list = what === 'flavour' ? L.flavours[name] : what === 'festival' ? L.festivals[name][2] : L[what]
      put = list ? (x) => list.push(x) : (x) => L.moments[what][ROLE[x[0]]].push(x.slice(2))
    } else put(row)
  }
}

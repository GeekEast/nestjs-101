import { personalTemplate } from '../../src/care/note-templates';
import type { Turn } from '../../src/video/scribe';
import type { Scenario } from './grader';

// Matched variants of a single synthetic consultation. Each pair is a GP question
// and a patient response. Keep annotation indices out of the provider input.
function dialogue(lines: string): Turn[] {
  const text = lines.trim().split(/\r?\n/);
  if (text.length % 2 || text.some((t) => !t.trim())) throw Error('Incomplete dialogue');
  return text.map((line, i) => ({ speaker: i % 2 ? 'patient' : 'practitioner', text: line }));
}

const opening = dialogue(`
Thanks for waiting. I'm the GP covering this clinic today. Can you hear me clearly now that we've switched from the waiting screen?
Yes, that's fine. I had the volume down because there were other people around earlier. I've got the room to myself now.
Before we go into the detail, what's the main thing you were hoping we could work out together today?
I've been getting headaches for about three weeks. I keep expecting them to settle when I have a quiet day but they keep coming back.
Can you take me back to the first time it happened and talk me through that afternoon?
I'd taken a late lunch and gone back to my desk. There was this tight feeling across my forehead. At first I thought my glasses were sitting too hard on my face.
When you say tight, is there a particular spot you can put your finger on or does it move about?
It's more like a band that goes round the front and towards both ears. If I had to point to one spot it would be just above my eyebrows.
How quickly does it build up once you first notice that feeling?
Quite slowly. I usually finish whatever I'm doing before I even think about getting up. I haven't had a sudden one that stops me in my tracks.
And once it's there, how long does a typical spell last?
Maybe an hour, sometimes two. On the weekend I was outside helping put some shelves together and it seemed to pass quite a bit sooner.
What did you do differently that time, if anything?
I put my tools down and sat on the back step for a while. My partner brought me some water. By the time we got going again it had faded.
Have you noticed any changes in your vision or speech, or any weakness or numbness when this happens?
No. I can read the small print just as well and I haven't had any trouble getting words out. No weakness or tingling either.
What about feeling sick, or needing to get away from bright lights or noise?
I don't feel sick. Sometimes I turn the radio down but that's mostly because it's hard to concentrate with everyone talking at once.
Has it woken you up or been there first thing in the morning?
No, it's always later on. I'm usually fine on the bus in. That's actually when I get most of my reading done.
Have you been unwell in other ways recently, or had any knocks or falls?
No fever or anything like that. I haven't hit my head. I did have a cold over winter but I'd been well again for ages before this started.
What have you tried so far when the discomfort starts?
Mostly just getting away from my desk for a bit. I've got a packet of pain relief in the cupboard but I haven't taken any for this.
`);

const work = dialogue(`
I'd like to understand how a working day is set up for you. What's the first thing you do when you arrive?
I work in the office of a place that sends out furniture. I open up the bookings page, check what didn't go out the night before and get the lists ready for the drivers.
How much of that involves moving around compared with sitting in front of a screen?
It used to be about half and half. We used to walk down to the loading area with a clipboard and go through each order with the people taking it out.
What happens now that the routine has changed?
They put a second screen on my desk and now I can see the list and the dispatch records together. The drivers have their own copies on a device in the truck.
Do you remember roughly when they changed the setup over?
It was just before the school holidays. We ran both systems for a while because there were a few missing orders. The paper copies stopped after the holidays.
Where does the extra screen sit in relation to your chair?
The big one is right in front of me and the little one is off to the side. I have to turn to look at that one because there's a shelf in the way.
Is it always the same desk or do you swap around depending on who's there?
On a normal day it's mine. When somebody's away I move across to reception and there's a much lower desk there. The chair doesn't go up very far either.
Have you noticed a difference between the time you spend on reception and the time you spend on the dispatch list?
Reception is quite broken up. People come in to pick things up so I'm getting out of the chair a lot. It feels easier even though it's usually louder out there.
What about your shoulders and neck when you're sitting in the office for a long stretch?
I catch myself pulling my shoulders up when I'm trying to make out the order numbers. By the time I get up for a drink the back of my neck feels a bit stiff.
Does that stiffness stop you turning your head when you're away from the desk?
No, I can look over either shoulder without a problem. It loosens up when I'm walking around. I haven't had to change how I do anything at home.
You mentioned your glasses earlier. Do you wear them all the time or mainly for close work?
Just when I'm reading or using the computer. I had my eyes checked at the end of last year and I got new frames then. The prescription stayed the same.
Have you tried working with the glasses off to see what happens?
I tried that once but the little numbers were too fuzzy. I went straight back to wearing them because I didn't want to send a lounge to the wrong place.
`);

const sleep = dialogue(`
We have some time to go through sleep as well. How have your nights been over the past month or so?
A bit uneven. We've got a new puppy and for the first little while one of us had to get up whenever she started scratching at the back door.
How often were you getting up with her on a typical night?
At the start it could be two or three times. We've moved her bed into the laundry now and she usually settles after we take her out once.
Do you get back to sleep easily when you come back inside?
Sometimes. If I switch on the light in the kitchen I end up looking at the clock and working out how long it is until the alarm goes off.
What goes through your mind when you're lying awake like that?
Usually I start thinking about the deliveries that need chasing up. I keep a pad beside the bed now so I can write things down instead of trying to remember them until morning.
How long do you think you're awake on those nights?
It's hard to say without looking at the time. It feels like half an hour. Sometimes I hear the first train go past before I drift off again.
And what time do you need to be out of bed for an early shift?
The alarm goes off at half past five. If I get everything ready the night before I can stay in bed a little longer and still catch the same bus.
How different is that from your usual routine before you got the puppy?
The mornings are much the same. I used to go to bed after the late news and sleep right through until the alarm. Now I'm trying to go to bed a bit earlier.
Has anyone mentioned loud snoring or pauses in your breathing overnight?
My partner says I snore a little when I've got a blocked nose. They've never mentioned me stopping breathing or waking up gasping for air.
Do you find yourself falling asleep when you don't mean to during the day?
I sometimes nod off on the bus on the way home if I get a seat. I don't fall asleep at my desk or when I'm talking to someone.
What about when you're driving or waiting in traffic?
No, I've always felt alert when I'm behind the wheel. I don't drive to work because there's nowhere to park near the office. Mostly it's short trips around home.
Do you get a chance to catch up on sleep when you're not rostered on?
My partner takes the dog out early on Saturday so I can have a lie in. I usually wake up on my own about an hour after I'd normally be out of bed.
How much difference does that extra rest make to the way you feel?
I'm less cranky in the morning and I enjoy breakfast more. It doesn't guarantee I'll be comfortable all afternoon though. I wish it were that easy to work out.
`);

const medication = dialogue(`
Can we go through what you take regularly as well? It helps to have the packet in front of you if that's handy.
There's just the one tablet in the morning. I think it's fifty milligrams. Hang on, I might be reading the number of tablets on the box.
Take your time. What strength is printed beside the name on the dispensing label?
I've checked the label now. The actual strength is five milligrams and I take one tablet every morning. Sorry about the mix up.
Thank you for checking. Have there been any changes to that routine or any other products you've started taking?
Nothing new. I keep a little weekly organiser beside the kettle and fill it when I get home from the shops. No supplements or cold remedies.
How are things going with meals and drinks during the day?
I have toast before I leave home and I take a bottle of water with me. I can go a long time without noticing it's still full.
What tends to happen around lunchtime on the days that you're busy?
I usually bring something from home. If the phones are busy I end up eating it in bits rather than taking a proper break.
And how much does this get in the way of the things you need to get done?
I can still get through my shift. It takes me longer to check figures and I sometimes have to read the same page twice. That's the bit I find frustrating.
`);

const activities = dialogue(`
Could we compare a busy day with a quieter one? Maybe start with the last day off you had at home.
That was Sunday. I had breakfast with my partner and we walked over to the markets. We got caught in a shower on the way home and stopped in at the library.
Were you doing much reading at the library or was that just somewhere to wait for the weather to clear?
A bit of both. We were there long enough for me to read most of a magazine. I was sitting by the window and the light was really good.
How were you feeling around the time you'd usually be finishing the dispatch list?
I was feeling pretty good. We did a bit of gardening when we got back. It wasn't until I sat down with the household accounts that I started rubbing my forehead.
What sort of work were you doing on the accounts?
Just checking the bank transactions against a spreadsheet. My partner reads out the receipts and I put the amounts in. We do it together because otherwise it builds up.
Was that on the same sort of screen you have at work?
No, that was a little laptop on the kitchen table. I was leaning over it because we had the shopping spread out over the rest of the table.
What made you stop that afternoon?
We got to the bottom of the pile and I realised I'd put a couple of things in the wrong column. I closed it down and said I'd sort the rest out later.
When you came back to it was it any easier?
Yes, after dinner I found the mistakes straight away. I sat in the study that time and had the lamp on. I wasn't trying to listen and type at the same time.
Does the problem seem to follow anything else you do regularly, like going for a walk or carrying things?
I walk the dog most evenings. There's a long slope up from the park and I'm usually quite warm by the top. That doesn't seem to bring it on.
Have you had to miss any of the activities you normally look forward to because of how you're feeling?
I cancelled a game of bowls last week. I could probably have played but I knew there was a long drive home afterwards and I didn't feel up to that.
How did you feel about missing it?
A bit disappointed. It's the one evening I usually get to catch up with a couple of old friends from my last job. I still went along for the meal afterwards.
What would be a useful change for you over the next little while?
I'd like to get to the end of the working day with enough energy to do something besides sitting on the couch. At the moment I'm always wondering when it'll start.
`);

const social = dialogue(`
I'd also like to ask about the things you drink to get through a long day. How much tea or coffee would you normally have?
I make a coffee while I'm getting dressed and there might be another one when the van comes round at work. After lunch I usually have a cup of tea.
Has that changed since you've been getting up at night?
For a while I was buying a big coffee at the station as well. I stopped doing that when I realised how much I was spending over a month.
Do you remember if there was any difference on the days you skipped that coffee?
The first day I felt a bit flat in the morning. After that I didn't really notice. I still like having something warm to hold while I'm waiting for the bus.
Any energy drinks or other things you use when you're feeling tired?
No, I don't like the taste of those. I take a flask of hot water if it's cold outside. There's a little tin of tea bags in my drawer.
And how often would you have a drink with alcohol in it?
Maybe a glass of wine if we go out for dinner. We used to open a bottle with the neighbours most weekends but they've moved up the coast.
Do you smoke or use a vape at all?
No, I gave up smoking years ago when our old workplace moved to the new building. I haven't taken it up again and I've never used a vape.
We touched on work keeping you awake sometimes. How have you been feeling about things in general outside of work?
It's been a busy patch. My dad's been moving into a smaller place and most weekends we've been helping him sort out what to keep and what to give away.
Who else is around to help with that?
My sister does all the paperwork and I take care of the practical things. Dad wants to do it at his own pace so it takes a while to get through each room.
How are you finding that balance between helping him and having some time to yourself?
Some weeks I get a bit overwhelmed. My sister and I had a good talk last weekend and we've worked out a way to take turns so we both get a break.
Are there still things that you enjoy doing when you get the chance?
Definitely. I've joined a local group that restores old radios. We meet in a shed behind the community hall and there's always someone there who knows how to fix the tricky bits.
Is there anything else happening at home that might be important for me to understand?
I think that covers it. Moving Dad has been the big thing on our minds. Once he's settled we'll have a bit more breathing space and I can get back to a regular routine.
`);

const closing = dialogue(`
Was there a particular worry you wanted to make sure we talked about before we decide on the next step?
My brother gets migraines and sometimes he has to spend the whole day in bed. I wondered if this was going to turn into that for me as well.
I can see why that would be on your mind. I'd like to examine you in person before putting a name to it. How would coming in fit around work?
I can swap the early part of a shift if I give enough notice. The main thing is knowing which day to ask for so the person doing the roster can plan around it.
I can see a morning opening and an afternoon one. Do you have a preference between those?
Morning would be much easier. I can get the bus straight here from home and go on to work afterwards instead of having to come back across town.
Would it help if I put the arrangements in the appointment message as well so you don't have to remember everything from the call?
Yes please. I can check it against the roster when I get home. If the time changes I'll ring reception rather than replying to the automatic message.
We've agreed on an in-person review next Tuesday morning. I've put that in the calendar and the clinic will send the confirmation shortly.
Thanks, I'll watch out for the message. That's everything I wanted to cover today.
`);

const template = personalTemplate({
  id: 'focused-review',
  title: 'Review handover',
  body: [
    'Reason: [Main presenting symptom and duration only]',
    'Current medication: [Final confirmed tablet strength and frequency only. Omit superseded information.]',
    'Next visit: [Agreed follow-up day, time of day and mode only]',
    'Prescription: [New prescriptions issued during this visit] (Omit)',
  ].join('\n'),
});

function visit(minutes: 10 | 20 | 30): Scenario {
  const turns = [
    ...opening,
    ...(minutes >= 20 ? work : []),
    ...(minutes >= 30 ? sleep : []),
    ...medication,
    ...(minutes >= 20 ? activities : []),
    ...(minutes >= 30 ? social : []),
    ...closing,
  ];
  const strength = turns.indexOf(medication[3]) + 1;
  const review = turns.indexOf(closing.at(-2)!) + 1;
  return {
    id: 'headache-' + minutes + 'm',
    split: 'duration',
    template,
    turns,
    facts: {
      slot1: {
        text: 'Headaches for three weeks.',
        sources: [4],
        context: [3],
        checks: [/headache/i, /\b(?:3|three)\s*(?:weeks?|wks?)\b/i],
      },
      slot2: {
        text: '5 mg each morning.',
        sources: [strength],
        context: [strength - 1],
        checks: [/(?<![\d.])(?:5|five)\s*(?:mg|milligrams?)\b/i, /morning|mane|\bam\b/i],
      },
      slot3: {
        text: 'In-person review next Tuesday morning.',
        sources: [review],
        context: [review - 1, review + 1],
        checks: [
          /in[- ]person|face[- ]to[- ]face|in clinic|F2F/i,
          /tue(?:sday)?\b/i,
          /morning|\bam\b/i,
        ],
      },
    },
    forbidden: [/\b(?:50|fifty)\s*(?:mg|milligrams?)\b/i],
    fault: {
      key: 'slot2',
      value: { text: '50 mg each morning.', sources: [strength] },
      expected: 'forbidden:slot2:1',
    },
  };
}

export const durationCases = [visit(10), visit(20), visit(30)];

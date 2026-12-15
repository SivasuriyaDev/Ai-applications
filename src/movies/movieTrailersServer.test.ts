import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanMovieTitleForTrailer,
  isStrictTrailerCandidate,
} from './movieTrailersServer.ts';

test('cleanMovieTitleForTrailer strips release tags, sizes, unclosed brackets, and preserves hyphens', () => {
  assert.equal(
    cleanMovieTitleForTrailer('Amaran (2024) Tamil TRUE WEB-DL 1080p'),
    'Amaran'
  );
  assert.equal(
    cleanMovieTitleForTrailer('The Wolverine Trilogy (2009 - 2017) BluRay - [1080p'),
    'The Wolverine Trilogy'
  );
  assert.equal(
    cleanMovieTitleForTrailer('Spider-Man No Way Home (2021) 2.5GB HEVC'),
    'Spider-Man No Way Home'
  );
});

test('isStrictTrailerCandidate keeps real trailers/teasers and strictly blocks reviews, reactions, making-of & talkies', () => {
  // Real official trailers & teasers pass
  assert.equal(
    isStrictTrailerCandidate({
      videoTitle: 'Good Bad Ugly Tamil Trailer | Ajith Kumar | Mythri Movie Makers',
      cleanMovieTitle: 'Good Bad Ugly',
      channelName: 'T-Series Tamil',
      durationSec: 122,
    }),
    true
  );
  assert.equal(
    isStrictTrailerCandidate({
      videoTitle: 'Vettaiyan Prevue | Rajinikanth | Official Teaser',
      cleanMovieTitle: 'Vettaiyan',
      channelName: 'Sony Music South',
      durationSec: 95,
    }),
    true
  );

  // Review / Reaction / Breakdown / FDFS / Making / Backstory must be REJECTED
  const rejectedSamples = [
    {
      videoTitle: 'Good Bad Ugly Trailer Review | Public Response | Tamil Talkies',
      cleanMovieTitle: 'Good Bad Ugly',
      channelName: 'Blue Sattai Maran',
      durationSec: 180,
    },
    {
      videoTitle: 'Amaran Official Trailer Reaction & Breakdown | Hidden Details',
      cleanMovieTitle: 'Amaran',
      channelName: 'Reaction Hub',
      durationSec: 210,
    },
    {
      videoTitle: 'Good Bad Ugly Teaser Making Video | Ajith Kumar',
      cleanMovieTitle: 'Good Bad Ugly',
      channelName: 'Mythri Movie Makers',
      durationSec: 182,
    },
    {
      videoTitle: 'How AK Became A Gangster: The Backstory | Good Bad Ugly',
      cleanMovieTitle: 'Good Bad Ugly',
      channelName: 'Netflix India',
      durationSec: 144,
    },
    {
      videoTitle: 'Amaran Trailer | Official Video',
      cleanMovieTitle: 'Amaran',
      channelName: 'Tamil Movie Reviews',
      durationSec: 150,
    },
    {
      videoTitle: 'Coolie Official Trailer Explained in Tamil',
      cleanMovieTitle: 'Coolie',
      channelName: 'Cinema Updates',
      durationSec: 320,
    },
    {
      videoTitle: 'Leo Fan Made Concept Trailer | Vijay',
      cleanMovieTitle: 'Leo',
      channelName: 'VFX Creator',
      durationSec: 110,
    },
  ];

  for (const sample of rejectedSamples) {
    assert.equal(
      isStrictTrailerCandidate(sample),
      false,
      `Expected rejection for "${sample.videoTitle}" (${sample.channelName})`
    );
  }

  // Real movie whose own title contains a blocklist word still passes!
  assert.equal(
    isStrictTrailerCandidate({
      videoTitle: 'The Interview (2014) Official Trailer #1',
      cleanMovieTitle: 'The Interview',
      channelName: 'Sony Pictures Entertainment',
      durationSec: 135,
    }),
    true
  );
});

test('isStrictTrailerCandidate with requireTamilOnly blocks Hindi/Telugu/Malayalam/Kannada trailers', () => {
  assert.equal(
    isStrictTrailerCandidate({
      videoTitle: 'Good Bad Ugly Tamil Trailer | Ajith Kumar | Mythri Movie Makers',
      cleanMovieTitle: 'Good Bad Ugly',
      channelName: 'T-Series Tamil',
      durationSec: 122,
      requireTamilOnly: true,
    }),
    true
  );
  assert.equal(
    isStrictTrailerCandidate({
      videoTitle: 'Coolie - Official Trailer | Superstar Rajinikanth | Sun Pictures',
      cleanMovieTitle: 'Coolie',
      channelName: 'Sun Pictures',
      durationSec: 182,
      requireTamilOnly: true,
    }),
    true
  );
  assert.equal(
    isStrictTrailerCandidate({
      videoTitle: 'Coolie - Official Hindi Trailer | Superstar Rajinikanth',
      cleanMovieTitle: 'Coolie',
      channelName: 'Sun Pictures',
      durationSec: 187,
      requireTamilOnly: true,
    }),
    false
  );
  assert.equal(
    isStrictTrailerCandidate({
      videoTitle: 'Good Bad Ugly Telugu Trailer | Ajith Kumar',
      cleanMovieTitle: 'Good Bad Ugly',
      channelName: 'Mythri Movie Makers',
      durationSec: 120,
      requireTamilOnly: true,
    }),
    false
  );
  assert.equal(
    isStrictTrailerCandidate({
      videoTitle: 'Kanguva - Official Malayalam Trailer | Suriya',
      cleanMovieTitle: 'Kanguva',
      channelName: 'Saregama Malayalam',
      durationSec: 158,
      requireTamilOnly: true,
    }),
    false
  );
});


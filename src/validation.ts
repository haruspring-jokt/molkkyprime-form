export interface SetScore {
  homePoints: number;
  awayPoints: number;
}

export function isValidSetScore({ homePoints, awayPoints }: SetScore): boolean {
  return Number.isInteger(homePoints) && Number.isInteger(awayPoints) &&
    homePoints >= 0 && homePoints <= 50 && awayPoints >= 0 && awayPoints <= 50 &&
    ((homePoints === 50 && awayPoints < 50) || (awayPoints === 50 && homePoints < 50));
}

export function validateScores(homeSets: number, awaySets: number, sets: SetScore[]): string[] {
  const errors: string[] = [];
  const validResult = [[4, 0], [4, 1], [4, 2], [5, 3], [4, 4]].some(
    ([a, b]) => (homeSets === a && awaySets === b) || (homeSets === b && awaySets === a)
  );
  if (!validResult) errors.push('セット数は4-0、4-1、4-2、5-3、4-4のいずれかにしてください。');
  if (sets.length !== homeSets + awaySets) errors.push('セット数と点数欄の数が一致しません。');
  let homeWins = 0;
  let awayWins = 0;
  sets.forEach((score, index) => {
    if (!isValidSetScore(score)) {
      errors.push(`第${index + 1}セットは片方を50点、もう片方を0〜49点にしてください。`);
    } else if (score.homePoints === 50) {
      homeWins++;
    } else {
      awayWins++;
    }
  });
  if (homeWins !== homeSets || awayWins !== awaySets) {
    errors.push('各セットの勝敗と獲得セット数が一致しません。');
  }
  return errors;
}

export function getPlayerCountNotice(count: number): { type: 'danger' | 'warning'; message: string } | null {
  if (count < 3) return { type: 'danger', message: '3名以上選択してください。' };
  if (count === 3) return { type: 'warning', message: '4名出場カウントがされません。' };
  if (count > 6) return { type: 'danger', message: '6名以内で選択してください。' };
  return null;
}

export function validatePlayers(home: string[], away: string[]): string[] {
  const errors: string[] = [];
  for (const [label, players] of [['ホーム', home], ['アウェイ', away]] as const) {
    if (new Set(players).size !== players.length || getPlayerCountNotice(players.length)?.type === 'danger') {
      errors.push(`${label}の出場選手を3〜6名選択してください。`);
    }
  }
  return errors;
}

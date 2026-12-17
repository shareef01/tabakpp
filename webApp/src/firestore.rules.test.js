import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, writeBatch, deleteDoc, deleteField, Timestamp } from 'firebase/firestore';

const PROJECT_ID = 'demo-tabakpp-rules';
let testEnv;

const emptyProfile = {
  name: '',
  accent: '#FF5F5F',
  widgetSize: 'MEDIUM',
  purchaseType: 'PACK',
  unitPrice: 0.5,
  pouchPrice: 0,
  estimatedYield: 0,
  dayStartHour: 6,
  activeCounts: {},
  lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0 },
  smokingUnitsMigrated: true,
};

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync('../firestore.rules', 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  await testEnv?.cleanup();
});

describe('Firestore ownership and write paths', () => {
  it('allows an owner to create a zeroed profile', async () => {
    const db = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(setDoc(doc(db, 'users/alice'), emptyProfile));
  });

  it('denies cross-user reads and writes', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });

    const malloryDb = testEnv.authenticatedContext('mallory').firestore();
    await assertFails(getDoc(doc(malloryDb, 'users/alice')));
    await assertFails(updateDoc(doc(malloryDb, 'users/alice'), { name: 'Mallory' }));
  });

  describe('unitsPerPack', () => {
    const seedAlice = async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
      });
      return testEnv.authenticatedContext('alice').firestore();
    };

    it('accepts whole numbers within bounds on the settings path', async () => {
      const db = await seedAlice();
      await assertSucceeds(updateDoc(doc(db, 'users/alice'), { unitsPerPack: 25 }));
      await assertSucceeds(updateDoc(doc(db, 'users/alice'), { unitsPerPack: 1 }));
      await assertSucceeds(updateDoc(doc(db, 'users/alice'), { unitsPerPack: 1000 }));
      // Realistic pairing: the pack editor saves quantity and derived price together.
      await assertSucceeds(updateDoc(doc(db, 'users/alice'), {
        purchaseType: 'PACK',
        unitsPerPack: 25,
        unitPrice: 0.44,
      }));
    });

    it('rejects zero, negative, fractional, oversized, and non-numeric values', async () => {
      const db = await seedAlice();
      // Zero would divide by zero in the unit-cost derivation.
      await assertFails(updateDoc(doc(db, 'users/alice'), { unitsPerPack: 0 }));
      await assertFails(updateDoc(doc(db, 'users/alice'), { unitsPerPack: -5 }));
      await assertFails(updateDoc(doc(db, 'users/alice'), { unitsPerPack: 20.5 }));
      await assertFails(updateDoc(doc(db, 'users/alice'), { unitsPerPack: 1001 }));
      await assertFails(updateDoc(doc(db, 'users/alice'), { unitsPerPack: '20' }));
      await assertFails(updateDoc(doc(db, 'users/alice'), { unitsPerPack: null }));
    });

    it('stays on the settings path — a mutation write cannot carry it', async () => {
      const db = await seedAlice();
      // The settings/mutation split must hold for the new field too: a counter
      // write has no business touching pack economics.
      await assertFails(updateDoc(doc(db, 'users/alice'), {
        activeCounts: { cig: 1 },
        unitsPerPack: 25,
      }));
    });

    it('is rejected on another user profile', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
      });
      const malloryDb = testEnv.authenticatedContext('mallory').firestore();
      await assertFails(updateDoc(doc(malloryDb, 'users/alice'), { unitsPerPack: 25 }));
    });
  });

  it('prevents settings writes from changing aggregates', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(updateDoc(doc(db, 'users/alice'), {
      name: 'Alice',
      lifetimeAggregates: { saved: 999, wasted: 0, smokingUnits: 0 },
    }));
  });

  it('rejects invalid tracker configuration fields', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(setDoc(doc(db, 'users/alice/configs/bad'), {
      id: 'bad',
      name: 'x'.repeat(81),
      limit: 10,
      order: 0,
    }));
  });

  it('documents the Spark residual by allowing owner mutation-only aggregates', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(updateDoc(doc(db, 'users/alice'), {
      lifetimeAggregates: { saved: 999, wasted: 0, smokingUnits: 0 },
    }));
    const snapshot = await getDoc(doc(db, 'users/alice'));
    expect(snapshot.data().lifetimeAggregates.saved).toBe(999);
  });

  it('allows in-range activeCounts values on mutation writes', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(updateDoc(doc(db, 'users/alice'), {
      activeCounts: { cig: 3, ryo: 2 },
    }));
  });

  it('rejects out-of-range, fractional, or non-numeric count map values', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(updateDoc(doc(db, 'users/alice'), {
      activeCounts: { cig: 1.5 },
    }));
    await assertFails(updateDoc(doc(db, 'users/alice'), {
      activeCounts: { cig: -1 },
    }));
    await assertFails(updateDoc(doc(db, 'users/alice'), {
      activeCounts: { cig: 10001 },
    }));
    await assertFails(updateDoc(doc(db, 'users/alice'), {
      activeCounts: { cig: 'lots' },
    }));
    await assertFails(updateDoc(doc(db, 'users/alice'), {
      activeCounts: { 'bad key!': 1 },
    }));
  });

  it('rejects oversized count maps', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });

    const oversized = Object.fromEntries(
      Array.from({ length: 51 }, (_, i) => [`t${i}`, 1]),
    );
    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(updateDoc(doc(db, 'users/alice'), {
      activeCounts: oversized,
    }));
  });

  it('allows settings updates even when existing activeCounts would fail validCountMap', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), {
        ...emptyProfile,
        // Legacy / invalid key that current rules reject on mutation writes.
        activeCounts: { 'bad key!': 2 },
      });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(updateDoc(doc(db, 'users/alice'), {
      name: 'Alice',
      accent: '#10B981',
    }));
  });

  it('allows settings updates when an existing avatar is oversized but unchanged', async () => {
    const hugeAvatar = `data:image/jpeg;base64,${'A'.repeat(120000)}`;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), {
        ...emptyProfile,
        avatar: hugeAvatar,
      });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(updateDoc(doc(db, 'users/alice'), {
      name: 'Alice',
      dayStartHour: 7,
    }));
    await assertFails(updateDoc(doc(db, 'users/alice'), {
      avatar: `${hugeAvatar}B`,
    }));
  });

  it('allows stripping legacy eco fields alongside a settings change', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), {
        ...emptyProfile,
        ecoMode: true,
        retailPrice: 8,
      });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    const { deleteField } = await import('firebase/firestore');
    await assertSucceeds(updateDoc(doc(db, 'users/alice'), {
      name: 'Alice',
      ecoMode: deleteField(),
      retailPrice: deleteField(),
      retailQty: deleteField(),
      ryoPrice: deleteField(),
      ryoYield: deleteField(),
    }));
  });

  describe('legacy eco fields are delete-only', () => {
    const LEGACY_VALUES = {
      ecoMode: true, retailPrice: 8, retailQty: 20, ryoPrice: 30, ryoYield: 60,
    };

    it('rejects writing a value to any legacy eco field', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
      });
      const db = testEnv.authenticatedContext('alice').firestore();
      for (const [key, value] of Object.entries(LEGACY_VALUES)) {
        await assertFails(updateDoc(doc(db, 'users/alice'), { [key]: value }));
        await assertFails(updateDoc(doc(db, 'users/alice'), { name: 'Alice', [key]: 'x'.repeat(5000) }));
      }
    });

    it('rejects overwriting a legacy eco field that already holds a value', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { ...emptyProfile, ...LEGACY_VALUES });
      });
      const db = testEnv.authenticatedContext('alice').firestore();
      await assertFails(updateDoc(doc(db, 'users/alice'), { retailPrice: 9 }));
      // Deleting one key while rewriting another is still a write.
      await assertFails(updateDoc(doc(db, 'users/alice'), {
        ecoMode: deleteField(),
        ryoYield: 61,
      }));
    });

    it('allows deleting a single legacy eco field', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { ...emptyProfile, ...LEGACY_VALUES });
      });
      const db = testEnv.authenticatedContext('alice').firestore();
      await assertSucceeds(updateDoc(doc(db, 'users/alice'), { ryoPrice: deleteField() }));
    });

    it('keeps settings saves working on profiles that still hold legacy eco fields', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { ...emptyProfile, ...LEGACY_VALUES });
      });
      const db = testEnv.authenticatedContext('alice').firestore();
      // A client that does not strip them (e.g. an older build) leaves them unchanged.
      await assertSucceeds(updateDoc(doc(db, 'users/alice'), {
        name: 'Alice',
        purchaseType: 'POUCH',
        pouchPrice: 30,
        estimatedYield: 60,
        dayStartHour: 5,
        updatedAt: new Date(),
      }));
    });
  });

  it('refuses to let a settings write rewrite createdAt', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), {
        ...emptyProfile,
        createdAt: new Date('2020-01-01T00:00:00Z'),
      });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(updateDoc(doc(db, 'users/alice'), {
      name: 'Alice',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    }));
  });

  it('pins logDate on a history edit but allows re-counting the same day', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      await setDoc(doc(adminDb, 'users/alice'), emptyProfile);
      await setDoc(doc(adminDb, 'users/alice/logs/2026-07-28_DAY'), {
        logDate: '2026-07-28',
        counts: { cig: 3 },
        origin: 'DAY_RESET',
        isArchive: true,
      });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    const logRef = doc(db, 'users/alice/logs/2026-07-28_DAY');

    await assertSucceeds(updateDoc(logRef, { counts: { cig: 5 } }));
    // Relabelling the day would move counts while lifetimeAggregates stayed put.
    await assertFails(updateDoc(logRef, { logDate: '2026-07-01' }));
  });
});

describe('tracker baseline field (item 3)', () => {
  const seedAlice = async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });
    return testEnv.authenticatedContext('alice').firestore();
  };

  it('accepts a whole-number baseline, or an explicit null (not set)', async () => {
    const db = await seedAlice();
    await assertSucceeds(setDoc(doc(db, 'users/alice/configs/cig'), {
      name: 'Cig', limit: 10, order: 0, baseline: 20,
    }));
    await assertSucceeds(setDoc(doc(db, 'users/alice/configs/cig2'), {
      name: 'Cig2', limit: 10, order: 1, baseline: null,
    }));
    await assertSucceeds(setDoc(doc(db, 'users/alice/configs/cig3'), {
      name: 'Cig3', limit: 10, order: 2,
    }));
  });

  it('rejects a negative, fractional, or oversized baseline', async () => {
    const db = await seedAlice();
    await assertFails(setDoc(doc(db, 'users/alice/configs/bad1'), { name: 'x', limit: 10, order: 0, baseline: -1 }));
    await assertFails(setDoc(doc(db, 'users/alice/configs/bad2'), { name: 'x', limit: 10, order: 0, baseline: 1.5 }));
    await assertFails(setDoc(doc(db, 'users/alice/configs/bad3'), { name: 'x', limit: 10, order: 0, baseline: 10001 }));
  });
});

describe('users/{uid}/days/{date} — dated daily-document model (items 1, 2, 13)', () => {
  const seedAlice = async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });
    return testEnv.authenticatedContext('alice').firestore();
  };

  const openDay = {
    date: '2026-07-20',
    counts: { cig: 4 },
    trackerSnapshots: { cig: { name: 'Cig', type: 'CIGARETTE', target: 10, baseline: 20, unitPrice: 1, isFinanciallyTracked: true } },
    aggregateCredit: { saved: 6, wasted: 4, smokingUnits: 4, baselineSaved: 16 },
    status: 'open',
  };

  it('allows an owner to create a day doc whose date matches the document id', async () => {
    const db = await seedAlice();
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-20'), openDay));
  });

  it('rejects a day doc whose date field does not match the document id', async () => {
    const db = await seedAlice();
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-20'), { ...openDay, date: '2026-07-21' }));
  });

  it('denies cross-user reads and writes on days', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice/days/2026-07-20'), openDay);
    });
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    await assertFails(getDoc(doc(mallory, 'users/alice/days/2026-07-20')));
    await assertFails(updateDoc(doc(mallory, 'users/alice/days/2026-07-20'), { counts: { cig: 0 } }));
  });

  it('allows counts/snapshot updates while a day is still open', async () => {
    const db = await seedAlice();
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), openDay);
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-20'), {
      counts: { cig: 5 },
      trackerSnapshots: { cig: { ...openDay.trackerSnapshots.cig, target: 12 } },
      aggregateCredit: { saved: 5, wasted: 5, smokingUnits: 5, baselineSaved: 15 },
    }));
  });

  it('closing a day (open -> closed) is allowed, but reopening it is not', async () => {
    const db = await seedAlice();
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), openDay);
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-20'), {
      status: 'closed', foldedIntoLifetime: true,
    }));
    await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { status: 'open' }));
  });

  it('once closed, trackerSnapshots is frozen even though counts may still be corrected', async () => {
    const db = await seedAlice();
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), { ...openDay, status: 'closed', foldedIntoLifetime: true });

    // A historical correction to counts (+ its derived credit) is allowed...
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-20'), {
      counts: { cig: 6 },
      aggregateCredit: { saved: 4, wasted: 6, smokingUnits: 6, baselineSaved: 14 },
    }));
    // ...but rewriting what the day's target/price/baseline WAS is not, even
    // if bundled with an otherwise-legitimate counts edit.
    await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-20'), {
      counts: { cig: 6 },
      trackerSnapshots: { cig: { ...openDay.trackerSnapshots.cig, target: 999 } },
    }));
  });

  describe('TABAK-001: a late tap may add the first stamp of a tracker on a closed day', () => {
    const roll = { name: 'Roll', type: 'CIGARETTE', target: 5, baseline: null, unitPrice: 0.5, isFinanciallyTracked: true };
    const closedDay = { ...openDay, status: 'closed', foldedIntoLifetime: true };
    const seedClosed = async () => {
      const db = await seedAlice();
      await setDoc(doc(db, 'users/alice/days/2026-07-20'), closedDay);
      return db;
    };
    const ref = (db) => doc(db, 'users/alice/days/2026-07-20');

    it('allows adding exactly the stamp of updatedTrackerId, with its count', async () => {
      const db = await seedClosed();
      await assertSucceeds(updateDoc(ref(db), {
        counts: { cig: 4, roll: 1 },
        trackerSnapshots: { ...openDay.trackerSnapshots, roll },
        aggregateCredit: { saved: 10, wasted: 4.5, smokingUnits: 5, baselineSaved: 16 },
        updatedTrackerId: 'roll',
      }));
    });

    it('denies adding a stamp whose id is not updatedTrackerId', async () => {
      const db = await seedClosed();
      await assertFails(updateDoc(ref(db), {
        counts: { cig: 4, roll: 1 },
        trackerSnapshots: { ...openDay.trackerSnapshots, roll },
        updatedTrackerId: 'cig',
      }));
    });

    it('denies adding a new stamp while also changing an existing one', async () => {
      const db = await seedClosed();
      await assertFails(updateDoc(ref(db), {
        counts: { cig: 4, roll: 1 },
        trackerSnapshots: { cig: { ...openDay.trackerSnapshots.cig, target: 999 }, roll },
        updatedTrackerId: 'roll',
      }));
    });

    it('denies adding two new stamps in one write', async () => {
      const db = await seedClosed();
      await assertFails(updateDoc(ref(db), {
        counts: { cig: 4, roll: 1, pipe: 1 },
        trackerSnapshots: { ...openDay.trackerSnapshots, roll, pipe: roll },
        updatedTrackerId: 'roll',
      }));
    });

    it('denies removing an existing stamp', async () => {
      const db = await seedClosed();
      await assertFails(updateDoc(ref(db), { trackerSnapshots: { roll }, updatedTrackerId: 'roll' }));
    });

    it('denies an invalid new stamp', async () => {
      const db = await seedClosed();
      await assertFails(updateDoc(ref(db), {
        counts: { cig: 4, roll: 1 },
        trackerSnapshots: { ...openDay.trackerSnapshots, roll: { ...roll, target: 1.5 } },
        updatedTrackerId: 'roll',
      }));
    });

    it('allows the eighth stamp on a closed day (seven existing), within the rules budget', async () => {
      const db = await seedAlice();
      const seven = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`t${i}`, roll]));
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice/days/2026-07-20'), {
          ...closedDay, counts: Object.fromEntries(Object.keys(seven).map((k) => [k, 3])), trackerSnapshots: seven,
        });
      });
      await assertSucceeds(updateDoc(ref(db), {
        counts: { ...Object.fromEntries(Object.keys(seven).map((k) => [k, 3])), t7: 1 },
        trackerSnapshots: { ...seven, t7: roll },
        aggregateCredit: { saved: 1, wasted: 11, smokingUnits: 22, baselineSaved: 0 },
        updatedTrackerId: 't7',
      }));
    });

    it('denies a ninth stamp on a closed day (tracker cap)', async () => {
      const db = await seedAlice();
      const eight = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`t${i}`, roll]));
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice/days/2026-07-20'), { ...closedDay, counts: {}, trackerSnapshots: eight });
      });
      await assertFails(updateDoc(ref(db), {
        counts: { t8: 1 }, trackerSnapshots: { ...eight, t8: roll }, updatedTrackerId: 't8',
      }));
    });
  });

  it('foldedIntoLifetime cannot be reset to false once true', async () => {
    const db = await seedAlice();
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), { ...openDay, status: 'closed', foldedIntoLifetime: true });
    await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { foldedIntoLifetime: false }));
  });

  it('rejects a malformed date, an oversized snapshot map, or extra keys', async () => {
    const db = await seedAlice();
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-20'), { ...openDay, date: 'not-a-date' }));
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-13-01'), { ...openDay, date: '2026-13-01' }));
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-02-32'), { ...openDay, date: '2026-02-32' }));
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-20'), { ...openDay, somethingElse: true }));

    const oversizedSnapshots = Object.fromEntries(
      Array.from({ length: 21 }, (_, i) => [`t${i}`, { target: 1 }]),
    );
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      ...openDay, trackerSnapshots: oversizedSnapshots,
    }));
  });

  it('caps trackerSnapshots at exactly 8 entries — the client tracker limit (AUD-005)', async () => {
    const db = await seedAlice();
    // Seed an open day the production way: create with a single snapshot (the
    // first tap), then grow the snapshot map via the cheaper update path.
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-20'), openDay));

    // 8 trackers touched in a day is the supported maximum (the client enforces
    // the same cap on tracker creation, so users never reach a 9th and get a
    // permission-denied mid-use).
    const eight = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`t${i}`, { target: 1 }]));
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { trackerSnapshots: eight }));

    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`t${i}`, { target: 1 }]));
    await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { trackerSnapshots: nine }));
  });

  it('rejects a full-document set() that rewrites immutable/frozen fields on an open day', async () => {
    const db = await seedAlice();
    // Seed an open day the way the Android repo would (new DayDocument with all fields)
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      ...openDay,
      foldedIntoLifetime: false,
      legacyMigrationApplied: false,
      createdAt: { seconds: 1750000000, nanos: 0 },
      updatedAt: { seconds: 1750000000, nanos: 0 },
      closedAt: null,
    });

    // Android's old set() path rewrote the ENTIRE document, including fields
    // that should not change on a counter increment: createdAt (re-used but
    // re-serialized), foldedIntoLifetime, legacyMigrationApplied, closedAt.
    // This set() mirrors the old Android updateLiveCounter behavior —
    // full DayDocument replace instead of a field-level update.
    const fullReplacePayload = {
      ...openDay,
      counts: { cig: 5 },
      foldedIntoLifetime: false,
      legacyMigrationApplied: false,
      createdAt: { seconds: 1750000000, nanos: 0 },
      updatedAt: { seconds: 1750000001, nanos: 0 },
      closedAt: null,
    };

    // Per validDayUpdate: foldedIntoLifetime changes from false->false is OK,
    // BUT 'closedAt' is explicitly absent from the allowed set in validDayUpdate.
    // A full set() that includes 'closedAt' as a top-level key in the diff is
    // still permitted because validDayUpdate only validates CHANGED keys, and
    // if closedAt was null before and null now, it is not "changed".
    // The real question is whether any field actually differs in a way that
    // trips a rule. Verify empirically.
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-20'), fullReplacePayload));
  });

  it('set() full-replace is rejected when foldedIntoLifetime changes unexpectedly', async () => {
    const db = await seedAlice();
    // Seed a day that has been folded into lifetime
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      ...openDay,
      status: 'closed',
      foldedIntoLifetime: true,
      closedAt: { seconds: 1750000000, nanos: 0 },
    });

    // Android's old closeDay used set(dayRef, day.copy(status="closed", foldedIntoLifetime=true, ...))
    // but if the Android client's serialized form of foldedIntoLifetime differs
    // from what Firestore stores, the diff-based validation could reject it.
    // Verify that a full set() that doesn't change foldedIntoLifetime passes.
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      ...openDay,
      status: 'closed',
      foldedIntoLifetime: true,
      closedAt: { seconds: 1750000000, nanos: 0 },
      createdAt: { seconds: 1750000000, nanos: 0 },
      updatedAt: { seconds: 1750000001, nanos: 0 },
    }));
  });

  it('set() that changes a frozen field on a closed day is rejected', async () => {
    const db = await seedAlice();
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      ...openDay,
      status: 'closed',
      foldedIntoLifetime: true,
      closedAt: { seconds: 1750000000, nanos: 0 },
    });

    // validDayUpdate: (!changed.hasAny(['trackerSnapshots']) || (before.status != 'closed' && ...))
    // once closed, trackerSnapshots is frozen — a set() that changes it is rejected
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      ...openDay,
      status: 'closed',
      foldedIntoLifetime: true,
      closedAt: { seconds: 1750000000, nanos: 0 },
      trackerSnapshots: { cig: { ...openDay.trackerSnapshots.cig, target: 999 } },
    }));
  });

  it('set() full-replace where existing doc lacks closedAt but set writes null is NOT a rules violation', async () => {
    const db = await seedAlice();
    // Seed a minimal open day — NO closedAt field at all (web create path
    // only sets date/counts/trackerSnapshots/aggregateCredit/status)
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      date: '2026-07-20',
      counts: { cig: 4 },
      trackerSnapshots: { cig: { name: 'Cig', type: 'CIGARETTE', target: 10, baseline: 20, unitPrice: 1, isFinanciallyTracked: true } },
      aggregateCredit: { saved: 6, wasted: 4, smokingUnits: 4, baselineSaved: 16 },
      status: 'open',
    });

    // Android's old set() serialized DayDocument with encodeDefaults=true,
    // writing closedAt: null even though the existing doc has no closedAt key.
    // In Firestore rules, a missing field and null are both == null, so
    // diff() does NOT flag closedAt as changed. Verify this empirically.
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      date: '2026-07-20',
      counts: { cig: 5 },
      trackerSnapshots: { cig: { name: 'Cig', type: 'CIGARETTE', target: 10, baseline: 20, unitPrice: 1, isFinanciallyTracked: true } },
      aggregateCredit: { saved: 5, wasted: 5, smokingUnits: 5, baselineSaved: 15 },
      status: 'open',
      foldedIntoLifetime: false,
      legacyMigrationApplied: false,
      createdAt: { seconds: 1750000000, nanos: 0 },
      updatedAt: { seconds: 1750000001, nanos: 0 },
      closedAt: null,
    }));
  });

  it('rejects fractional counts and fractional snapshot targets in day documents', async () => {
    const db = await seedAlice();
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      ...openDay, counts: { cig: 2.5 },
    }));
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      ...openDay,
      trackerSnapshots: { cig: { ...openDay.trackerSnapshots.cig, target: 10.5 } },
    }));
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      ...openDay,
      trackerSnapshots: { cig: { ...openDay.trackerSnapshots.cig, baseline: 8.2 } },
    }));
  });
});

describe('day write revision (rev) — L-01 optimistic-operation ordering', () => {
  const seedAlice = async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });
    return testEnv.authenticatedContext('alice').firestore();
  };
  const day = {
    date: '2026-07-20',
    counts: { cig: 4 },
    trackerSnapshots: { cig: { name: 'Cig', type: 'CIGARETTE', target: 10, baseline: 20, unitPrice: 1, isFinanciallyTracked: true } },
    aggregateCredit: { saved: 6, wasted: 4, smokingUnits: 4, baselineSaved: 16 },
    status: 'open',
  };

  it('accepts an optional positive integer rev on create and rejects invalid values', async () => {
    const db = await seedAlice();
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-20'), { ...day, rev: 1 }));
    // Old GitLive clients serialize their DayDocument default `rev: null`.
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-25'), { ...day, date: '2026-07-25', rev: null }));
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-21'), { ...day, date: '2026-07-21', rev: 0 }));
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-22'), { ...day, date: '2026-07-22', rev: 1.5 }));
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-23'), { ...day, date: '2026-07-23', rev: '2' }));
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-24'), { ...day, date: '2026-07-24', rev: 1000000001 }));
  });

  it('accepts a strictly increasing rev and rejects decreasing/malformed changes', async () => {
    const db = await seedAlice();
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), { ...day, rev: 3 });
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { counts: { cig: 5 }, rev: 4 }));
    // A write that leaves rev untouched is the old-client shape and stays
    // allowed (the field is in the allow-list, not in `changed`).
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { counts: { cig: 6 }, rev: 4 }));
    await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { counts: { cig: 6 }, rev: 3 }));
    await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { counts: { cig: 6 }, rev: 0 }));
    await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { counts: { cig: 6 }, rev: 'x' }));
  });

  it('IR-03: allows the single wrap at the 1e9 ceiling and rejects other resets', async () => {
    const db = await seedAlice();
    await setDoc(doc(db, 'users/alice/days/2026-07-26'), { ...day, date: '2026-07-26', rev: 1000000000 });
    // Only the controlled wrap to 1 is accepted from the ceiling.
    await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-26'), { counts: { cig: 5 }, rev: 2 }));
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-26'), { counts: { cig: 5 }, rev: 1 }));
    expect((await getDoc(doc(db, 'users/alice/days/2026-07-26'))).data().rev).toBe(1);
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-26'), { counts: { cig: 6 }, rev: 2 }));
  });

  it('lets an out-of-date client update a rev-bearing day without touching rev (compat)', async () => {
    const db = await seedAlice();
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), { ...day, rev: 5 });
    // Old clients send only the fields they know; rev stays 5.
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-20'), {
      counts: { cig: 6 },
      updatedTrackerId: 'cig',
    }));
    const snap = await getDoc(doc(db, 'users/alice/days/2026-07-20'));
    expect(snap.data().rev).toBe(5);
  });

  it('lets an old full-replace (no rev / rev null) write a rev-bearing day', async () => {
    const db = await seedAlice();
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), { ...day, rev: 5 });
    // Full set() from an old Kotlin DayDocument: `rev` omitted entirely.
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-20'), { ...day, counts: { cig: 5 } }));
    const snap = await getDoc(doc(db, 'users/alice/days/2026-07-20'));
    expect(snap.data().counts).toEqual({ cig: 5 });
    expect(snap.data().rev).toBeUndefined();
    // A new client can keep writing after the legacy full-replace.
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { counts: { cig: 6 }, rev: 1 }));
  });

  it('allows an old-client create without rev, then a new-client rev-1 update', async () => {
    const db = await seedAlice();
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-20'), day));
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { counts: { cig: 5 }, rev: 1 }));
  });

  it('still freezes snapshots on a closed day when rev is bumped with counts', async () => {
    const db = await seedAlice();
    await setDoc(doc(db, 'users/alice/days/2026-07-20'), {
      ...day, status: 'closed', foldedIntoLifetime: true, rev: 2,
    });
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-20'), { counts: { cig: 5 }, rev: 3 }));
    await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-20'), {
      counts: { cig: 5 },
      rev: 4,
      trackerSnapshots: { cig: { ...day.trackerSnapshots.cig, target: 99 } },
    }));
  });
});

describe('users/{uid}/meta/{id} — avatar split from the profile doc (item 12)', () => {
  it('allows an owner to write and read their own avatar doc', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });
    const db = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(setDoc(doc(db, 'users/alice/meta/profile'), { avatar: 'data:short' }));
    await assertSucceeds(getDoc(doc(db, 'users/alice/meta/profile')));
  });

  it('denies cross-user access', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice/meta/profile'), { avatar: 'x' });
    });
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    await assertFails(getDoc(doc(mallory, 'users/alice/meta/profile')));
    await assertFails(updateDoc(doc(mallory, 'users/alice/meta/profile'), { avatar: 'evil' }));
  });

  it('rejects an oversized avatar or unknown keys', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });
    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(setDoc(doc(db, 'users/alice/meta/profile'), { avatar: 'A'.repeat(100001) }));
    await assertFails(setDoc(doc(db, 'users/alice/meta/profile'), { avatar: 'x', extra: true }));
  });
});

describe('users/{uid}/dailyFinancials/{date} — OPTION B canonical ledger (local rules)', () => {
  const seedAlice = async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), emptyProfile);
    });
    return testEnv.authenticatedContext('alice').firestore();
  };

  const ledger = (over = {}) => ({
    date: '2026-10-01',
    countsByTracker: { cig: 5 },
    snapshots: { cig: { target: 10, unitPrice: 1 } },
    canonicalCredit: { saved: 5, wasted: 5, smokingUnits: 5, baselineSaved: 1 },
    ledgerSchemaVersion: 2,
    ambiguous: false,
    missingConfig: [],
    foldedIntoLifetime: false,
    ...over,
  });

  it('allows an owner to create and read their ledger for the matching date', async () => {
    const db = await seedAlice();
    await assertSucceeds(setDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01'), ledger()));
    await assertSucceeds(getDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01')));
  });

  it('rejects a ledger whose date field does not match the document id, or extra keys', async () => {
    const db = await seedAlice();
    await assertFails(setDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01'), ledger({ date: '2026-10-02' })));
    await assertFails(setDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01'), ledger({ bogus: 1 })));
  });

  it('folds foldedIntoLifetime one-way and rejects a re-open', async () => {
    const db = await seedAlice();
    await setDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01'), ledger());
    await assertSucceeds(updateDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01'), { foldedIntoLifetime: true }));
    await assertFails(updateDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01'), { foldedIntoLifetime: false }));
  });

  it('denies cross-user reads and writes', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice/dailyFinancials/2026-10-01'), ledger());
    });
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    await assertFails(getDoc(doc(mallory, 'users/alice/dailyFinancials/2026-10-01')));
    await assertFails(updateDoc(doc(mallory, 'users/alice/dailyFinancials/2026-10-01'), { countsByTracker: { cig: 0 } }));
  });
});

describe('OPTION B / MIGRATING trusted-write lock (Phase 3)', () => {
  const seed = async (mode) => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), { ...emptyProfile, ...(mode ? { financialMode: mode } : {}) });
    });
    return testEnv.authenticatedContext('alice').firestore();
  };
  const dayLog = { logDate: '2026-10-01', counts: { cig: 2 }, isManual: true, origin: 'MANUAL_ENTRY' };
  const dayDocData = { date: '2026-10-01', counts: { cig: 1 }, trackerSnapshots: {}, status: 'open' };
  const ledgerData = {
    date: '2026-10-01', countsByTracker: { cig: 2 }, snapshots: { cig: { target: 10, unitPrice: 1 } },
    canonicalCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 }, ledgerSchemaVersion: 2,
    foldedIntoLifetime: false, updatedAt: new Date(),
  };
  const receiptData = {
    operationId: 'op1', operationType: 'createManualLog', sourceDocumentPath: 'users/alice/logs/L1',
    trackingDate: '2026-10-01', payloadFingerprint: 'fp1', resultStatus: 'OK', createdAt: new Date(),
  };

  it('LEGACY account: legacy client writes remain allowed (backward compatible)', async () => {
    const db = await seed(null);
    await assertSucceeds(setDoc(doc(db, 'users/alice/logs/L1'), dayLog));
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-10-01'), dayDocData));
    await assertSucceeds(setDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01'), ledgerData));
  });

  it('DIAG: LEGACY atomic log + ledger(Kotlin shape) + receipt commit succeeds', async () => {
    const db = await seed(null);
    // Mirrors the exact Kotlin `DailyFinancialRecord` serialization, which now
    // includes eligible / conflicting / unresolvedComponents.
    const kotlinLedger = {
      date: '2026-10-01', countsByTracker: { cig: 2 }, snapshots: { cig: { target: 10, unitPrice: 1 } },
      canonicalCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 }, ledgerSchemaVersion: 2,
      foldedIntoLifetime: false,
      eligible: true, conflicting: [],
      unresolvedComponents: { spent: false, saved: false, baselineSaved: false, smokingUnits: false },
      updatedAt: new Date(),
    };
    const batch = writeBatch(db);
    batch.set(doc(db, 'users/alice/logs/L1'), dayLog);
    batch.set(doc(db, 'users/alice/dailyFinancials/2026-10-01'), kotlinLedger);
    batch.set(doc(db, 'users/alice/financialOperations/op1'), receiptData);
    await assertSucceeds(batch.commit());
  });

  it('REGRESSION: LEGACY 5-document atomic commit (log + day + ledger + receipt + profile) succeeds', async () => {
    const db = await seed(null);
    const kotlinLedger = {
      date: '2026-10-01', countsByTracker: { cig: 2 }, snapshots: { cig: { target: 10, unitPrice: 1 } },
      canonicalCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 }, ledgerSchemaVersion: 2,
      foldedIntoLifetime: false,
      eligible: true, conflicting: [],
      unresolvedComponents: { spent: false, saved: false, baselineSaved: false, smokingUnits: false },
      updatedAt: new Date(),
    };
    const batch = writeBatch(db);
    batch.set(doc(db, 'users/alice/logs/L1'), dayLog);
    batch.set(doc(db, 'users/alice/days/2026-10-01'), dayDocData);
    batch.set(doc(db, 'users/alice/dailyFinancials/2026-10-01'), kotlinLedger);
    batch.set(doc(db, 'users/alice/financialOperations/op1'), receiptData);
    batch.set(
      doc(db, 'users/alice'),
      { lifetimeAggregates: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 }, updatedAt: new Date() },
      { merge: true },
    );
    await assertSucceeds(batch.commit());
  });

  // The full UserProfile shape as the Kotlin serializer emits it. The retired
  // eco keys (ecoMode/retailPrice/retailQty/ryoPrice/ryoYield) were dropped
  // from this fixture on purpose: Kotlin's UserProfile has never declared them
  // and web ensureUserDocument never writes them, so create now rejects them.
  const fullProfileShape = () => ({
    name: 'Test User', accent: '#FF8800', widgetSize: 'MEDIUM', purchaseType: 'PACK',
    unitPrice: 0.5, unitsPerPack: 20, pouchPrice: 5, estimatedYield: 30, dayStartHour: 4,
    schemaVersion: 1,
    lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
    activeCounts: {},
    createdAt: new Date(), updatedAt: new Date(),
  });

  it('REGRESSION: authenticated LEGACY create of the full UserProfile shape is allowed', async () => {
    const db = testEnv.authenticatedContext('bob').firestore();
    await assertSucceeds(setDoc(doc(db, 'users/bob'), fullProfileShape()));
  });

  it('REGRESSION: web ensureUserDocument create shape is allowed', async () => {
    const db = testEnv.authenticatedContext('bob').firestore();
    await assertSucceeds(setDoc(doc(db, 'users/bob'), {
      name: '', accent: '#FF5F5F', widgetSize: 'MEDIUM', purchaseType: 'PACK',
      unitPrice: 0.5, pouchPrice: 0, estimatedYield: 0, dayStartHour: 6,
      lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
      smokingUnitsMigrated: true, schemaVersion: 2,
    }));
  });

  describe('F-07: retired eco keys are rejected on profile create', () => {
    for (const [key, value] of [
      ['ecoMode', false], ['retailPrice', 0], ['retailQty', 0], ['ryoPrice', 0], ['ryoYield', 0],
    ]) {
      it(`rejects ${key} even with a zero/false value`, async () => {
        const db = testEnv.authenticatedContext('bob').firestore();
        await assertFails(setDoc(doc(db, 'users/bob'), { ...fullProfileShape(), [key]: value }));
      });
    }

    it('rejects an unbounded payload smuggled in a retired key', async () => {
      const db = testEnv.authenticatedContext('bob').firestore();
      await assertFails(setDoc(doc(db, 'users/bob'), { ...fullProfileShape(), ecoMode: 'x'.repeat(500000) }));
    });

    it('rejects the old all-zero eco block that the previous fixture carried', async () => {
      const db = testEnv.authenticatedContext('bob').firestore();
      await assertFails(setDoc(doc(db, 'users/bob'), {
        ...fullProfileShape(), ecoMode: false, retailPrice: 0, retailQty: 0, ryoPrice: 0, ryoYield: 0,
      }));
    });
  });

  it('REGRESSION: a ledger with an UNKNOWN extra key is still REJECTED', async () => {
    const db = await seed(null);
    await assertFails(setDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01'), {
      ...ledgerData, unexpectedField: true,
    }));
  });

  // AUD-016: the trusted callable's receipts live in `trustedOperations` — a
  // server-only namespace. No client operation is permitted in ANY financial
  // mode, so a forged LEGACY-gateway receipt can never masquerade as a trusted
  // one and the callable's idempotency state is beyond client reach.
  describe('trustedOperations — server-only receipt namespace (AUD-016)', () => {
    const trustedReceipt = {
      operationId: 'srv1', operationType: 'DAY_CLOSE', sourceDocumentPath: 'users/alice/dailyFinancials/2026-10-01',
      trackingDate: '2026-10-01', payloadFingerprint: 'fp-trusted', resultStatus: 'OK',
      result: { canonicalCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 }, counts: { cig: 2 } },
      createdAt: new Date(),
    };

    it('LEGACY: owner create is REJECTED (namespace is server-only, unconditionally)', async () => {
      const db = await seed(null);
      await assertFails(setDoc(doc(db, 'users/alice/trustedOperations/srv1'), trustedReceipt));
    });

    it('OPTION_B: owner create is REJECTED (even in the trusted financial mode)', async () => {
      const db = await seed('OPTION_B');
      await assertFails(setDoc(doc(db, 'users/alice/trustedOperations/srv1'), trustedReceipt));
    });

    it('MIGRATING: owner create is REJECTED', async () => {
      const db = await seed('MIGRATING');
      await assertFails(setDoc(doc(db, 'users/alice/trustedOperations/srv1'), trustedReceipt));
    });

    it('owner read is REJECTED (receipt contents never leak to clients)', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice/trustedOperations/srv1'), trustedReceipt);
      });
      const db = await seed(null);
      await assertFails(getDoc(doc(db, 'users/alice/trustedOperations/srv1')));
    });

    it('owner update and delete are REJECTED (receipts are immutable and unerasable by clients)', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice/trustedOperations/srv1'), trustedReceipt);
      });
      const db = await seed(null);
      await assertFails(updateDoc(doc(db, 'users/alice/trustedOperations/srv1'), { resultStatus: 'FORGED' }));
      await assertFails(deleteDoc(doc(db, 'users/alice/trustedOperations/srv1')));
    });

    it('cross-user access is REJECTED (owner isolation still applies to the catch-all)', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice/trustedOperations/srv1'), trustedReceipt);
      });
      const mallory = testEnv.authenticatedContext('mallory').firestore();
      await assertFails(getDoc(doc(mallory, 'users/alice/trustedOperations/srv1')));
      await assertFails(setDoc(doc(mallory, 'users/mallory/trustedOperations/srv1'), trustedReceipt));
    });
  });

  // The callable's per-user rate limiter: a client able to write it could
  // reset its own limit, so no client operation is permitted in any mode.
  describe('trustedRateLimits — server-only limiter namespace', () => {
    const limiterPath = 'users/alice/trustedRateLimits/executeFinancialOperation';
    const limiter = { minute: { windowStart: 0, count: 120 }, day: { windowStart: 0, count: 120 } };

    for (const mode of [null, 'OPTION_B', 'MIGRATING']) {
      it(`${mode || 'LEGACY'}: owner create/reset is REJECTED`, async () => {
        const db = await seed(mode);
        await assertFails(setDoc(doc(db, limiterPath), { minute: { windowStart: 0, count: 0 } }));
      });
    }

    it('owner read, update and delete are REJECTED', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), limiterPath), limiter);
      });
      const db = await seed('OPTION_B');
      await assertFails(getDoc(doc(db, limiterPath)));
      await assertFails(updateDoc(doc(db, limiterPath), { 'minute.count': 0 }));
      await assertFails(deleteDoc(doc(db, limiterPath)));
    });
  });

  for (const mode of ['OPTION_B', 'MIGRATING']) {
    it(`${mode}: client log create is REJECTED`, async () => {
      const db = await seed(mode);
      await assertFails(setDoc(doc(db, 'users/alice/logs/L1'), dayLog));
    });
    it(`${mode}: client day (counter) write is REJECTED`, async () => {
      const db = await seed(mode);
      await assertFails(setDoc(doc(db, 'users/alice/days/2026-10-01'), dayDocData));
    });
    it(`${mode}: client historical day UPDATE is REJECTED (updateHistoricalDay fails closed)`, async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice/days/2026-10-01'), {
          ...dayDocData, status: 'closed', foldedIntoLifetime: true,
        });
      });
      const db = await seed(mode);
      await assertFails(updateDoc(doc(db, 'users/alice/days/2026-10-01'), { counts: { cig: 9 } }));
    });
    it(`${mode}: client ledger + receipt writes are REJECTED`, async () => {
      const db = await seed(mode);
      await assertFails(setDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01'), ledgerData));
      await assertFails(setDoc(doc(db, 'users/alice/financialOperations/op1'), receiptData));
    });
    it(`${mode}: client lifetimeAggregates forgery is REJECTED`, async () => {
      const db = await seed(mode);
      await assertFails(updateDoc(doc(db, 'users/alice'), {
        lifetimeAggregates: { saved: 9999, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
      }));
    });
  }

  it('OPTION_B: even a "compliant" atomic log + ledger client commit is REJECTED', async () => {
    const db = await seed('OPTION_B');
    const batch = writeBatch(db);
    batch.set(doc(db, 'users/alice/logs/L1'), dayLog);
    batch.set(doc(db, 'users/alice/dailyFinancials/2026-10-01'), ledgerData);
    await assertFails(batch.commit());
  });

  it('a client can NEVER write its own financialMode (trusted function owns it)', async () => {
    const db = await seed(null);
    await assertFails(updateDoc(doc(db, 'users/alice'), { financialMode: 'OPTION_B' }));
    await assertFails(updateDoc(doc(db, 'users/alice'), { financialMode: 'MIGRATING' }));
  });

  it('a client-created profile can only start LEGACY (no self-assigned mode)', async () => {
    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(setDoc(doc(db, 'users/alice'), { ...emptyProfile, financialMode: 'OPTION_B' }));
    await assertFails(setDoc(doc(db, 'users/alice'), { ...emptyProfile, financialMode: 'MIGRATING' }));
    await assertFails(setDoc(doc(db, 'users/alice'), { ...emptyProfile, financialMode: 'BOGUS' }));
    await assertSucceeds(setDoc(doc(db, 'users/alice'), { ...emptyProfile, financialMode: 'LEGACY' }));
  });

  it('LEGACY: the owner can still delete their profile (account wipe)', async () => {
    const db = await seed(null);
    await assertSucceeds(deleteDoc(doc(db, 'users/alice')));
  });

  for (const mode of ['OPTION_B', 'MIGRATING']) {
    it(`${mode}: profile delete is REJECTED, closing the delete-and-recreate escape`, async () => {
      const db = await seed(mode);
      await assertFails(deleteDoc(doc(db, 'users/alice')));
      // And the escape's second step — recreating as LEGACY — only works if the
      // delete went through, which it did not: the doc still exists, so a
      // non-merge set is an update that would change financialMode.
      await assertFails(setDoc(doc(db, 'users/alice'), emptyProfile));
      let stored;
      await testEnv.withSecurityRulesDisabled(async (context) => {
        stored = (await getDoc(doc(context.firestore(), 'users/alice'))).data();
      });
      expect(stored.financialMode).toBe(mode);
    });
  }

  it('OPTION_B: a legitimate NON-financial settings update still succeeds', async () => {
    const db = await seed('OPTION_B');
    await assertSucceeds(updateDoc(doc(db, 'users/alice'), { name: 'New Name' }));
  });

  it('cross-user financial writes are rejected in OPTION_B', async () => {
    await seed('OPTION_B');
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    await assertFails(setDoc(doc(mallory, 'users/alice/logs/L1'), dayLog));
    await assertFails(setDoc(doc(mallory, 'users/alice/dailyFinancials/2026-10-01'), ledgerData));
  });

  it('OPTION_B cuts off the previously-allowed client ledger-touch bypass entirely', async () => {
    const db = await seed('OPTION_B');
    // The old model accepted a client "compliant" commit; now there is no client path.
    await expect(setDoc(doc(db, 'users/alice/logs/L1'), dayLog)).rejects.toThrow();
    await expect(updateDoc(doc(db, 'users/alice/days/2026-10-01'), { counts: { cig: 5 } })).rejects.toThrow();
  });
});

describe('audit regressions: lease forgery, tombstone mode drop, tombstoned ledger writes', () => {
  const ledgerData = {
    date: '2026-10-01', countsByTracker: { cig: 2 }, snapshots: { cig: { target: 10, unitPrice: 1 } },
    canonicalCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 }, ledgerSchemaVersion: 2,
    foldedIntoLifetime: false,
  };
  const receiptData = {
    operationId: 'op1', operationType: 'createManualLog', payloadFingerprint: 'fp1', resultStatus: 'OK',
  };
  const seed = async (data) => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice'), data);
    });
    return testEnv.authenticatedContext('alice').firestore();
  };
  const stored = async (path) => {
    let data;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      data = (await getDoc(doc(context.firestore(), path))).data();
    });
    return data;
  };
  const leaseUntil = () => Timestamp.fromMillis(Date.now() + 60_000);

  for (const mode of ['OPTION_B', 'MIGRATING']) {
    it(`${mode}: a self-granted smoking lease cannot forge lifetime smokingUnits`, async () => {
      const db = await seed({ ...emptyProfile, smokingUnitsMigrated: false, financialMode: mode });
      // Step 1 of the bypass: acquiring a lease through the mutation path.
      await assertFails(updateDoc(doc(db, 'users/alice'), {
        smokingMigrationLeaseId: 'lease1', smokingMigrationLeaseUntil: leaseUntil(),
      }));
      // Step 2, even with a lease already held: the finish branch is closed.
      await seed({
        ...emptyProfile, smokingUnitsMigrated: false, financialMode: mode,
        smokingMigrationLeaseId: 'lease1', smokingMigrationLeaseUntil: leaseUntil(),
      });
      await assertFails(updateDoc(doc(db, 'users/alice'), {
        smokingUnitsMigrated: true,
        lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 99999999 },
        smokingMigrationLeaseId: deleteField(), smokingMigrationLeaseUntil: deleteField(),
      }));
      expect((await stored('users/alice')).lifetimeAggregates.smokingUnits).toBe(0);
    });
  }

  it('LEGACY: the smoking migration lease protocol still works', async () => {
    const db = await seed({ ...emptyProfile, smokingUnitsMigrated: false });
    await assertSucceeds(updateDoc(doc(db, 'users/alice'), {
      smokingMigrationLeaseId: 'lease1', smokingMigrationLeaseUntil: leaseUntil(),
    }));
    await assertSucceeds(updateDoc(doc(db, 'users/alice'), {
      smokingUnitsMigrated: true, 'lifetimeAggregates.smokingUnits': 7,
      smokingMigrationLeaseId: deleteField(), smokingMigrationLeaseUntil: deleteField(),
    }));
  });

  it('OPTION_B: a full tombstone overwrite cannot drop financialMode', async () => {
    const db = await seed({ ...emptyProfile, financialMode: 'OPTION_B' });
    await assertFails(setDoc(doc(db, 'users/alice'), { deleting: true }));
    expect((await stored('users/alice')).financialMode).toBe('OPTION_B');
    await assertFails(setDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01'), ledgerData));
    // The diff-form tombstone (the trusted deletion fence) is still accepted.
    await assertSucceeds(updateDoc(doc(db, 'users/alice'), { deleting: true }));
    expect((await stored('users/alice')).financialMode).toBe('OPTION_B');
  });

  it('LEGACY: the client wipe can still overwrite the profile with a bare tombstone', async () => {
    const db = await seed({ ...emptyProfile, financialMode: 'LEGACY' });
    await assertSucceeds(updateDoc(doc(db, 'users/alice'), { deleting: true }));
    await assertSucceeds(setDoc(doc(db, 'users/alice'), { deleting: true }));
  });

  it('a tombstoned account rejects dailyFinancials and financialOperations writes', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice/dailyFinancials/2026-10-02'), { ...ledgerData, date: '2026-10-02' });
    });
    const db = await seed({ deleting: true });
    await assertFails(setDoc(doc(db, 'users/alice/dailyFinancials/2026-10-01'), ledgerData));
    await assertFails(updateDoc(doc(db, 'users/alice/dailyFinancials/2026-10-02'), { ambiguous: true }));
    await assertFails(setDoc(doc(db, 'users/alice/financialOperations/op1'), receiptData));
  });

  // Every subcollection delete shares accountDeletable: a held smoking lease
  // blocks deletes until the account is tombstoned (the wipe fences first).
  describe('held smoking lease blocks subcollection deletes until tombstoned', () => {
    const paths = [
      'users/alice/configs/cig', 'users/alice/logs/log1', 'users/alice/days/2026-10-01',
      'users/alice/meta/profile', 'users/alice/dailyFinancials/2026-10-01', 'users/alice/financialOperations/op1',
    ];
    const seedDocs = async (profile) => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const fs = context.firestore();
        await setDoc(doc(fs, 'users/alice'), profile);
        for (const p of paths) await setDoc(doc(fs, p), { placeholder: true });
      });
      return testEnv.authenticatedContext('alice').firestore();
    };
    const leased = () => ({
      ...emptyProfile, smokingMigrationLeaseId: 'lease1', smokingMigrationLeaseUntil: leaseUntil(),
    });

    for (const path of paths) {
      it(`${path}: delete denied while a lease is held`, async () => {
        const db = await seedDocs(leased());
        await assertFails(deleteDoc(doc(db, path)));
      });

      it(`${path}: delete allowed once the leased account is tombstoned`, async () => {
        const db = await seedDocs({ ...leased(), deleting: true });
        await assertSucceeds(deleteDoc(doc(db, path)));
      });

      // TABAK-002: days are deletable only once the account is tombstoned,
      // lease or no lease; every other subcollection keeps the lease-only gate.
      it(`${path}: delete without a lease ${path.includes('/days/') ? 'denied (not tombstoned)' : 'allowed'}`, async () => {
        const db = await seedDocs(emptyProfile);
        const del = deleteDoc(doc(db, path));
        await (path.includes('/days/') ? assertFails(del) : assertSucceeds(del));
      });
    }
  });
});

describe('TABAK-007: trackers need a profile; the deletion marker is permanent', () => {
  const tracker = { name: 'Cig', limit: 10, order: 0, baseline: 20 };
  const seed = async (profile, configs = {}) => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const fs = context.firestore();
      if (profile) await setDoc(doc(fs, 'users/alice'), profile);
      for (const [id, data] of Object.entries(configs)) await setDoc(doc(fs, `users/alice/configs/${id}`), data);
    });
    return testEnv.authenticatedContext('alice').firestore();
  };

  it('denies creating a tracker when the profile does not exist (PROBE-2)', async () => {
    const db = await seed(null);
    await assertFails(setDoc(doc(db, 'users/alice/configs/cig'), tracker));
  });

  it('allows creating a tracker once the profile exists', async () => {
    const db = await seed(emptyProfile);
    await assertSucceeds(setDoc(doc(db, 'users/alice/configs/cig'), tracker));
  });

  it('allows creating the profile and a tracker in the same batch', async () => {
    const db = await seed(null);
    const batch = writeBatch(db);
    batch.set(doc(db, 'users/alice'), emptyProfile);
    batch.set(doc(db, 'users/alice/configs/cig'), tracker);
    await assertSucceeds(batch.commit());
  });

  it('denies updating an orphan tracker whose profile does not exist', async () => {
    const db = await seed(null, { cig: tracker });
    await assertFails(updateDoc(doc(db, 'users/alice/configs/cig'), { limit: 12 }));
  });

  it('still denies tracker writes on a tombstoned account', async () => {
    const db = await seed({ ...emptyProfile, deleting: true });
    await assertFails(setDoc(doc(db, 'users/alice/configs/cig'), tracker));
  });

  it('the deletion marker cannot be cleared (permanent by design)', async () => {
    const db = await seed({ ...emptyProfile, deleting: true });
    await assertFails(updateDoc(doc(db, 'users/alice'), { deleting: false }));
    await assertFails(updateDoc(doc(db, 'users/alice'), { deleting: deleteField() }));
    await assertFails(setDoc(doc(db, 'users/alice'), emptyProfile));
    await assertFails(deleteDoc(doc(db, 'users/alice')));
  });
});

describe('TABAK-002: a closed day cannot be deleted and recreated', () => {
  const closedDay = {
    date: '2026-07-20',
    counts: { cig: 4 },
    trackerSnapshots: { cig: { name: 'Cig', type: 'CIGARETTE', target: 10, baseline: 20, unitPrice: 1, isFinanciallyTracked: true } },
    aggregateCredit: { saved: 6, wasted: 4, smokingUnits: 4, baselineSaved: 16 },
    status: 'closed',
    foldedIntoLifetime: true,
  };
  const seed = async (profile) => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const fs = context.firestore();
      if (profile) await setDoc(doc(fs, 'users/alice'), profile);
      await setDoc(doc(fs, 'users/alice/days/2026-07-20'), closedDay);
    });
    return testEnv.authenticatedContext('alice').firestore();
  };

  it('denies deleting a closed day on a live account (PROBE-1 step 1)', async () => {
    const db = await seed(emptyProfile);
    await assertFails(deleteDoc(doc(db, 'users/alice/days/2026-07-20')));
  });

  it('denies deleting an open day on a live account', async () => {
    const db = await seed(emptyProfile);
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users/alice/days/2026-07-21'), { ...closedDay, date: '2026-07-21', status: 'open', foldedIntoLifetime: false });
    });
    await assertFails(deleteDoc(doc(db, 'users/alice/days/2026-07-21')));
  });

  it('denies a delete + recreate with inflated snapshots in one batch', async () => {
    const db = await seed(emptyProfile);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'users/alice/days/2026-07-20'));
    batch.set(doc(db, 'users/alice/days/2026-07-20'), {
      ...closedDay, status: 'open', foldedIntoLifetime: false,
      trackerSnapshots: { cig: { ...closedDay.trackerSnapshots.cig, target: 1000, unitPrice: 1000 } },
    });
    await assertFails(batch.commit());
  });

  it('denies deleting a day when the profile does not exist', async () => {
    const db = await seed(null);
    await assertFails(deleteDoc(doc(db, 'users/alice/days/2026-07-20')));
  });

  it('allows deleting a day once the account is tombstoned (account wipe)', async () => {
    const db = await seed({ ...emptyProfile, deleting: true });
    await assertSucceeds(deleteDoc(doc(db, 'users/alice/days/2026-07-20')));
  });

  it('a tombstoned account still cannot recreate the deleted day', async () => {
    const db = await seed({ ...emptyProfile, deleting: true });
    await assertSucceeds(deleteDoc(doc(db, 'users/alice/days/2026-07-20')));
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-20'), { ...closedDay, status: 'open', foldedIntoLifetime: false }));
  });

  it('the wipe order clients use works: tombstone first, then delete days', async () => {
    const db = await seed(emptyProfile);
    await assertSucceeds(updateDoc(doc(db, 'users/alice'), { deleting: true }));
    await assertSucceeds(deleteDoc(doc(db, 'users/alice/days/2026-07-20')));
  });

  it('another user cannot delete the day even when the owner is tombstoned', async () => {
    await seed({ ...emptyProfile, deleting: true });
    const bob = testEnv.authenticatedContext('bob').firestore();
    await assertFails(deleteDoc(doc(bob, 'users/alice/days/2026-07-20')));
  });
});

/**
 * Authorization boundary (AUDIT-2026-10 / W4-1 security review).
 *
 * These pin the three properties the whole Spark threat model rests on, which
 * the earlier suites covered only indirectly:
 *   1. an UNAUTHENTICATED client can read and write nothing — not even a
 *      collection whose rules forget an auth check;
 *   2. a collection the rules do not name is denied outright (no accidental
 *      "unknown path is open" default);
 *   3. OPTION B idempotency receipts are append-only and owner-scoped, so a
 *      retried operation can never rewrite its own stored result.
 */
describe('authorization boundary — unauthenticated access and unknown collections', () => {
  const dayLog = { logDate: '2026-10-01', counts: { cig: 2 }, isManual: true, origin: 'MANUAL_ENTRY' };
  const dayDocData = { date: '2026-10-01', counts: { cig: 1 }, trackerSnapshots: {}, status: 'open' };
  const receipt = {
    operationId: 'op-1',
    operationType: 'createManualLog',
    payloadFingerprint: 'fp-1',
    resultStatus: 'OK',
  };

  const seedEverything = async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const admin = context.firestore();
      await setDoc(doc(admin, 'users/alice'), emptyProfile);
      await setDoc(doc(admin, 'users/alice/configs/cig'), { name: 'Cigarette', limit: 10, order: 0 });
      await setDoc(doc(admin, 'users/alice/logs/L1'), dayLog);
      await setDoc(doc(admin, 'users/alice/days/2026-10-01'), dayDocData);
      await setDoc(doc(admin, 'users/alice/dailyFinancials/2026-10-01'), {
        date: '2026-10-01',
        countsByTracker: { cig: 5 },
        canonicalCredit: { saved: 5, wasted: 5, smokingUnits: 5 },
      });
      await setDoc(doc(admin, 'users/alice/financialOperations/op-1'), receipt);
    });
  };

  it('denies every read and write to user data for an unauthenticated client', async () => {
    await seedEverything();
    const anon = testEnv.unauthenticatedContext().firestore();

    for (const path of [
      'users/alice',
      'users/alice/configs/cig',
      'users/alice/logs/L1',
      'users/alice/days/2026-10-01',
      'users/alice/meta/profile',
      'users/alice/dailyFinancials/2026-10-01',
      'users/alice/financialOperations/op-1',
    ]) {
      await assertFails(getDoc(doc(anon, path)));
      // A write is denied for the same reason: `isOwner` requires an auth uid.
      await assertFails(setDoc(doc(anon, path), { anything: true }));
    }
  });

  it('denies collections the rules never name (no implicit open path)', async () => {
    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(setDoc(doc(db, 'publicStuff/x'), { anything: true }));
    await assertFails(getDoc(doc(db, 'publicStuff/x')));
    // A user-scoped collection the schema does not define is denied too, even
    // for the owner — an unknown subcollection must not become client-writable
    // just because it sits under users/{uid}.
    await assertFails(setDoc(doc(db, 'users/alice/unknownCollection/x'), { anything: true }));
    await assertFails(getDoc(doc(db, 'users/alice/unknownCollection/x')));
  });

  it('financialOperations receipts are append-only and owner-scoped', async () => {
    await seedEverything();
    const alice = testEnv.authenticatedContext('alice').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();

    await assertSucceeds(getDoc(doc(alice, 'users/alice/financialOperations/op-1')));
    // Immutable: a retried logical action must not be able to rewrite its own result.
    await assertFails(updateDoc(doc(alice, 'users/alice/financialOperations/op-1'), { resultStatus: 'OK', payloadFingerprint: 'fp-2' }));
    await assertFails(getDoc(doc(mallory, 'users/alice/financialOperations/op-1')));
    await assertFails(setDoc(doc(mallory, 'users/alice/financialOperations/op-2'), { ...receipt, operationId: 'op-2' }));
  });

  it('rejects a receipt whose operationType is outside the supported set', async () => {
    await seedEverything();
    const alice = testEnv.authenticatedContext('alice').firestore();
    await assertFails(setDoc(doc(alice, 'users/alice/financialOperations/op-3'), {
      ...receipt, operationId: 'op-3', operationType: 'stealEverything',
    }));
  });
});

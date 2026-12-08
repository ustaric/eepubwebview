/**
 * @file docs/src/demoData.js
 * @description 정적 데모 전용 100% 가상(Mock) 데이터 스냅샷 팩토리 (ESM Component)
 * - 실제 서버 경로, 도메인, IP, API 키, 토큰은 일절 포함하지 않고 문서용/예시용 값만 제공합니다.
 */

/**
 * 초기화 및 리셋에 사용할 초기 데모 데이터 전체를 생성합니다.
 * @returns {Object} 데모 상태 스냅샷 객체
 */
export function createInitialDemoData() {
  return {
    serverMeta: {
      currentServerUrl: 'https://demo-server.example.com',
      redirectUri: 'https://demo-server.example.com/auth/google/callback',
      githubRepoUrl: 'https://github.com/ustaric/refresh-server',
      readerUrl: 'https://epubwebview.vercel.app',
      hasToken: true
    },

    env: {
      STORAGE_MODE: 'true',
      ENFORCE_STORAGE_API_KEY: 'true',
      ENABLE_ROOT_API_KEY: 'false',
      DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/000000000000/••••demo',
      hasDiscordWebhook: true,
      DISCORD_ALERT_TYPES: '500,403,429,ATTACK,RESOURCE',
      DISCORD_DAILY_DIGEST: 'true',
      PORT: '3001',
      HOST: '127.0.0.1',
      TOKEN_FILE: './data/token.enc',
      READER_URL: 'https://epubwebview.vercel.app',
      ALLOWED_ORIGIN: 'https://epubwebview.vercel.app,http://localhost:5173',
      GOOGLE_CLIENT_ID: 'demo-client-000000.apps.googleusercontent.com',
      GOOGLE_REDIRECT_URI: 'https://demo-server.example.com/auth/google/callback',
      hasGoogleSecret: true,
      hasEncryptionKey: true,
      hasRootApiKey: false
    },

    systemStats: {
      cpu: 24,
      ram: 48,
      disk: 61,
      lastCheckedAt: '2026. 12. 08. 21:50:00'
    },

    storageMetrics: {
      activeBooksCount: 38,
      archivedBooksCount: 14,
      totalDataSizeMb: '642.8 MB',
      lastCalculatedAt: '2026. 12. 08. 21:49:30'
    },

    recentLogs: [
      {
        timestamp: '2026. 12. 08. 21:49:42',
        ip: '192.0.2.10',
        user: 'user_hong01 (홍길동)',
        device: 'Galaxy Tab S9 (Android)',
        action: 'PROGRESS_SYNC',
        target: 'book_demian_01.json',
        status: 200
      },
      {
        timestamp: '2026. 12. 08. 21:48:19',
        ip: '192.0.2.25',
        user: 'user_tablet02 (거실 태블릿)',
        device: 'iPad Air (Safari)',
        action: 'EPUB_DOWNLOAD',
        target: 'the_little_prince.epub',
        status: 200
      },
      {
        timestamp: '2026. 12. 08. 21:45:03',
        ip: '198.51.100.77',
        user: '-',
        device: 'curl/8.4.0 (Unknown)',
        action: 'PATH_TRAVERSAL_BLOCK',
        target: '/api/storage/../../etc/passwd',
        status: 403
      },
      {
        timestamp: '2026. 12. 08. 21:41:50',
        ip: '192.0.2.88',
        user: 'user_guest03 (게스트)',
        device: 'Chrome Desktop (Win11)',
        action: 'RATE_LIMIT_LOCK',
        target: '/api/storage/remote/books',
        status: 429
      },
      {
        timestamp: '2026. 12. 08. 21:38:11',
        ip: '192.0.2.10',
        user: 'user_hong01 (홍길동)',
        device: 'Pixel 9 Pro (Chrome)',
        action: 'COVER_UPLOAD',
        target: 'cover_crime_punishment.webp',
        status: 200
      },
      {
        timestamp: '2026. 12. 08. 21:31:04',
        ip: '203.0.113.15',
        user: '-',
        device: 'Scanner Bot',
        action: 'INVALID_API_KEY',
        target: '/api/storage/snapshot',
        status: 401
      },
      {
        timestamp: '2026. 12. 08. 21:22:47',
        ip: '192.0.2.25',
        user: 'user_tablet02 (거실 태블릿)',
        device: 'iPad Air (Safari)',
        action: 'REMOTE_LIBRARY_LIST',
        target: 'shared/fantasy_collection',
        status: 200
      },
      {
        timestamp: '2026. 12. 08. 21:14:30',
        ip: '192.0.2.10',
        user: 'user_hong01 (홍길동)',
        device: 'Galaxy Tab S9 (Android)',
        action: 'BOOK_ARCHIVE',
        target: 'karamazov_brothers.epub',
        status: 200
      }
    ],

    logFiles: [
      {
        date: '2026-12-08',
        relativePath: 'logs/access-2026-12-08.json',
        linesCount: 142,
        sizeKb: '38.4 KB',
        previewJson: {
          date: '2026-12-08',
          timezone: 'Asia/Seoul',
          totalEntries: 142,
          securitySummary: { blocked403: 1, rateLimited429: 1, unauthorized401: 1 },
          sampleEntries: [
            {
              timestamp: '2026-12-08T12:49:42.104Z',
              correlationId: 'req_demo_9f1a',
              ip: '192.0.2.10',
              user: 'user_hong01',
              action: 'PROGRESS_SYNC',
              target: 'book_demian_01.json',
              status: 200
            },
            {
              timestamp: '2026-12-08T12:45:03.812Z',
              correlationId: 'req_demo_7b02',
              ip: '198.51.100.77',
              user: '-',
              action: 'PATH_TRAVERSAL_BLOCK',
              target: '/api/storage/../../etc/passwd',
              status: 403
            }
          ]
        }
      },
      {
        date: '2026-12-07',
        relativePath: 'logs/access-2026-12-07.json',
        linesCount: 218,
        sizeKb: '57.1 KB',
        previewJson: {
          date: '2026-12-07',
          timezone: 'Asia/Seoul',
          totalEntries: 218,
          securitySummary: { blocked403: 0, rateLimited429: 0, unauthorized401: 2 },
          sampleEntries: [
            {
              timestamp: '2026-12-07T14:12:09.002Z',
              correlationId: 'req_demo_44aa',
              ip: '192.0.2.25',
              user: 'user_tablet02',
              action: 'REMOTE_IMPORT',
              target: 'sherlock_holmes_complete.epub',
              status: 200
            }
          ]
        }
      },
      {
        date: '2026-12-06',
        relativePath: 'logs/access-2026-12-06.json',
        linesCount: 95,
        sizeKb: '24.6 KB',
        previewJson: {
          date: '2026-12-06',
          timezone: 'Asia/Seoul',
          totalEntries: 95,
          securitySummary: { blocked403: 0, rateLimited429: 0, unauthorized401: 0 }
        }
      }
    ],

    crashReports: [
      {
        fileName: 'layout-anomaly-20261208-01.json',
        userFolder: 'user_hong01',
        createdAt: '2026-12-08T11:20:15.000Z',
        totalAnomalies: 3,
        sizeKb: '4.2 KB',
        previewJson: {
          reportId: 'crash_demo_01',
          userFolder: 'user_hong01',
          bookTitle: '카라마조프 가의 형제들 (샘플)',
          viewport: { width: 1080, height: 1920, columns: 2 },
          totalAnomalies: 3,
          anomalies: [
            { type: 'OVERFLOW_COLUMN_CLIP', spineIndex: 14, cfi: 'epubcfi(/6/30!/4/2/18)', deltaPx: 14 },
            { type: 'ZERO_HEIGHT_IMAGE_BOX', spineIndex: 14, selector: 'img.chapter-ornament' }
          ]
        }
      },
      {
        fileName: 'pagination-timeout-20261207-02.json',
        userFolder: 'root',
        createdAt: '2026-12-07T09:05:44.000Z',
        totalAnomalies: 1,
        sizeKb: '1.9 KB',
        previewJson: {
          reportId: 'crash_demo_02',
          userFolder: 'root',
          bookTitle: '대용량 백과사전 샘플.txt',
          totalAnomalies: 1,
          anomalies: [
            { type: 'SECTION_LAYOUT_SLOW', durationMs: 2410, chapterLength: 184200 }
          ]
        }
      }
    ],

    selfTest: {
      running: false,
      suites: [
        { key: 'all', label: '전체 계약 통합 자가진단', availableCount: 5 },
        { key: 'security', label: '보안·경로격리·RateLimit 계약', availableCount: 2 },
        { key: 'storage', label: '스토리지·할당량·묘비 계약', availableCount: 2 },
        { key: 'observability', label: '관제·메트릭·이벤트버스 계약', availableCount: 1 }
      ],
      lastResult: {
        ok: true,
        suite: 'all',
        label: '전체 계약 통합 자가진단',
        total: 6,
        pass: 6,
        fail: 0,
        skipped: 0,
        durationMs: 412.6,
        finishedAt: '2026-12-08T12:40:00.000Z',
        tests: [
          { index: 1, name: 'securityGuard: 심볼릭 링크 및 상위 경로(../) 탈출 차단 검증', status: 'pass', durationMs: 48.2 },
          { index: 2, name: 'apiKeyManager: 기기 한도 초과 및 차단 기기 403 거부 검증', status: 'pass', durationMs: 63.1 },
          { index: 3, name: 'bookStorageEngine: books/archive 원자적 이동 및 메타 정합성', status: 'pass', durationMs: 91.4 },
          { index: 4, name: 'remoteLibraryEngine: 기기별 허용 폴더 은닉(Stealth) 필터링', status: 'pass', durationMs: 72.8 },
          { index: 5, name: 'apiMetrics: 라우트 정규화 및 P95/P99 히스토그램 산출', status: 'pass', durationMs: 54.0 },
          { index: 6, name: 'alertDispatcher: 1KB 초과 페이로드 파일 첨부 분기 계약', status: 'pass', durationMs: 83.1 }
        ],
        rawOutput:
          'TAP version 13\n' +
          '# Subtest: securityGuard: 심볼릭 링크 및 상위 경로(../) 탈출 차단 검증\n' +
          'ok 1 - securityGuard: 심볼릭 링크 및 상위 경로(../) 탈출 차단 검증 (48.20ms)\n' +
          'ok 2 - apiKeyManager: 기기 한도 초과 및 차단 기기 403 거부 검증 (63.10ms)\n' +
          'ok 3 - bookStorageEngine: books/archive 원자적 이동 및 메타 정합성 (91.40ms)\n' +
          'ok 4 - remoteLibraryEngine: 기기별 허용 폴더 은닉(Stealth) 필터링 (72.80ms)\n' +
          'ok 5 - apiMetrics: 라우트 정규화 및 P95/P99 히스토그램 산출 (54.00ms)\n' +
          'ok 6 - alertDispatcher: 1KB 초과 페이로드 파일 첨부 분기 계약 (83.10ms)\n' +
          '1..6\n# tests 6\n# pass 6\n# fail 0\n'
      },
      suiteCatalog: {
        security: {
          label: '보안·경로격리·RateLimit 계약',
          tests: [
            { index: 1, name: 'validateSafePath: realpath 기준 외부 디렉터리 차단', status: 'pass', durationMs: 31.4 },
            { index: 2, name: 'isAllowedBookFile: .epub/.txt/.webp/.json 외 확장자 차단', status: 'pass', durationMs: 22.8 },
            { index: 3, name: 'httpUtils: 로그인/OTP 브루트포스 Rate Limit 카운팅 검증', status: 'pass', durationMs: 41.2 }
          ]
        },
        storage: {
          label: '스토리지·할당량·묘비 계약',
          tests: [
            { index: 1, name: 'storageContext: 사용자별 직렬 락(withUserStorageLock) 동시성 보호', status: 'pass', durationMs: 66.0 },
            { index: 2, name: 'checkUserStorageQuota: 할당 용량 초과 시 413 거부', status: 'pass', durationMs: 44.5 },
            { index: 3, name: 'adminLibraryInspector: 파손 JSON 및 0KB EPUB 이상 징후 탐지', status: 'pass', durationMs: 58.3 }
          ]
        },
        observability: {
          label: '관제·메트릭·이벤트버스 계약',
          tests: [
            { index: 1, name: 'eventBus: 상관 ID(correlationId) 전파 및 링 버퍼 유지', status: 'pass', durationMs: 19.7 },
            { index: 2, name: 'apiMetrics: 정규화 라우트 패턴 버킷 집계 일관성', status: 'pass', durationMs: 28.9 }
          ]
        }
      }
    },

    apiMetrics: {
      activeInFlight: 2,
      totalRequests: 1428,
      error4xx: 6,
      error5xx: 0,
      errorRatePercent: 0.42,
      avgMs: 18.45,
      p50Ms: 12.1,
      p95Ms: 64.8,
      p99Ms: 142.3,
      routes: [
        { method: 'GET', route: '/api/storage/snapshot', count: 512, error4xx: 1, error5xx: 0, avgMs: 14.2, p95Ms: 41.5, maxMs: 92.4 },
        { method: 'POST', route: '/api/storage/books/:id/settings', count: 420, error4xx: 0, error5xx: 0, avgMs: 11.8, p95Ms: 29.0, maxMs: 67.1 },
        { method: 'GET', route: '/api/storage/books/:id/epub', count: 164, error4xx: 1, error5xx: 0, avgMs: 84.3, p95Ms: 312.6, maxMs: 640.0 },
        { method: 'GET', route: '/api/storage/remote/books', count: 138, error4xx: 2, error5xx: 0, avgMs: 46.7, p95Ms: 2140.5, maxMs: 2480.2 },
        { method: 'GET', route: '/api/storage/covers/:fileName', count: 129, error4xx: 1, error5xx: 0, avgMs: 9.4, p95Ms: 24.8, maxMs: 55.3 },
        { method: 'POST', route: '/api/auth/device/exchange-otp', count: 38, error4xx: 1, error5xx: 0, avgMs: 21.6, p95Ms: 52.1, maxMs: 88.9 },
        { method: 'GET', route: '/api/admin/system-stats', count: 27, error4xx: 0, error5xx: 0, avgMs: 7.2, p95Ms: 15.4, maxMs: 22.0 }
      ]
    },

    events: [
      {
        timestamp: '2026-12-08T12:49:42.104Z',
        severity: 'info',
        eventType: 'api.request.completed',
        source: 'apiMetrics',
        correlationId: 'req_demo_9f1a',
        metadata: { method: 'POST', route: '/api/storage/books/:id/settings', status: 200, durationMs: 11.4 }
      },
      {
        timestamp: '2026-12-08T12:47:18.550Z',
        severity: 'warning',
        eventType: 'api.response.slow',
        source: 'apiMetrics',
        correlationId: 'req_demo_8e2c',
        metadata: { method: 'GET', route: '/api/storage/remote/books', durationMs: 2140.5, thresholdMs: 2000 }
      },
      {
        timestamp: '2026-12-08T12:45:03.812Z',
        severity: 'high',
        eventType: 'security.path.blocked',
        source: 'securityGuard',
        correlationId: 'req_demo_7b02',
        metadata: { ip: '198.51.100.77', reason: 'PATH_TRAVERSAL', target: '/api/storage/../../etc/passwd' }
      },
      {
        timestamp: '2026-12-08T12:41:50.219Z',
        severity: 'warning',
        eventType: 'security.rate_limit.exceeded',
        source: 'httpUtils',
        correlationId: 'req_demo_6a41',
        metadata: { ip: '192.0.2.88', user: 'user_guest03', limitPerMin: 600 }
      },
      {
        timestamp: '2026-12-08T12:38:11.004Z',
        severity: 'info',
        eventType: 'audit.storage.cover_saved',
        source: 'auditLogger',
        correlationId: 'req_demo_5d19',
        metadata: { user: 'user_hong01', fileName: 'cover_crime_punishment.webp', sizeKb: 42.6 }
      },
      {
        timestamp: '2026-12-08T12:31:04.773Z',
        severity: 'warning',
        eventType: 'security.auth.invalid_key',
        source: 'storageAuthGuard',
        correlationId: 'req_demo_3c8e',
        metadata: { ip: '203.0.113.15', route: '/api/storage/snapshot', status: 401 }
      },
      {
        timestamp: '2026-12-08T12:25:00.000Z',
        severity: 'info',
        eventType: 'system.resource.healthy',
        source: 'infraMonitor',
        correlationId: '',
        metadata: { cpu: 24, ram: 48, disk: 61 }
      },
      {
        timestamp: '2026-12-08T12:18:22.411Z',
        severity: 'info',
        eventType: 'admin.shared_folders.updated',
        source: 'adminLibraryRoutes',
        correlationId: 'req_demo_1a08',
        metadata: { actor: 'admin-session', folderCount: 3 }
      },
      {
        timestamp: '2026-12-08T12:10:05.330Z',
        severity: 'info',
        eventType: 'api.request.completed',
        source: 'apiMetrics',
        correlationId: 'req_demo_0f99',
        metadata: { method: 'GET', route: '/api/storage/snapshot', status: 200, durationMs: 13.8 }
      }
    ],

    users: [
      {
        folderName: 'user_hong01',
        memo: '홍길동 서재',
        status: 'ACTIVE',
        remainingHours: 0,
        quotaMb: 2048,
        usedMb: 412,
        percent: 20,
        bookCount: 24,
        maxDevices: 6,
        deviceCount: 3,
        blockedDeviceCount: 0,
        lastAccessedAt: '2026-12-08T12:49:42.000Z',
        devices: [
          {
            deviceId: 'dev_demo_tabs9_001',
            deviceName: 'Galaxy Tab S9 (Android)',
            lastIp: '192.0.2.10',
            lastSeen: '2026-12-08T12:49:42.000Z',
            status: 'active'
          },
          {
            deviceId: 'dev_demo_pixel9_002',
            deviceName: 'Pixel 9 Pro (Chrome)',
            lastIp: '192.0.2.10',
            lastSeen: '2026-12-08T12:38:11.000Z',
            status: 'active'
          },
          {
            deviceId: 'dev_demo_win11_003',
            deviceName: '서재 PC (Edge)',
            lastIp: '192.0.2.14',
            lastSeen: '2026-12-07T14:20:00.000Z',
            status: 'active'
          }
        ]
      },
      {
        folderName: 'user_tablet02',
        memo: '거실 태블릿',
        status: 'ACTIVE',
        remainingHours: 0,
        quotaMb: 1024,
        usedMb: 790,
        percent: 77,
        bookCount: 14,
        maxDevices: 4,
        deviceCount: 2,
        blockedDeviceCount: 1,
        lastAccessedAt: '2026-12-08T12:48:19.000Z',
        devices: [
          {
            deviceId: 'dev_demo_ipad_101',
            deviceName: 'iPad Air (Safari)',
            lastIp: '192.0.2.25',
            lastSeen: '2026-12-08T12:48:19.000Z',
            status: 'active'
          },
          {
            deviceId: 'dev_demo_oldphone_102',
            deviceName: '분실 기기 (구형 폰)',
            lastIp: '198.51.100.42',
            lastSeen: '2026-11-29T08:11:00.000Z',
            status: 'blocked'
          }
        ]
      },
      {
        folderName: 'user_guest03',
        memo: '게스트 체험 초대',
        status: 'PENDING',
        remainingHours: 18,
        quotaMb: 512,
        usedMb: 0,
        percent: 0,
        bookCount: 0,
        maxDevices: 2,
        deviceCount: 0,
        blockedDeviceCount: 0,
        lastAccessedAt: null,
        devices: []
      }
    ],

    userLibraries: {
      user_hong01: {
        books: [
          {
            bookId: 'book_demian_01',
            title: '데미안 (헤르만 헤세 · 데모 샘플)',
            location: 'books',
            progress: '64.2%',
            anomalies: [],
            isRecordOnly: false,
            cloudCoverFileName: 'cover_demian.webp',
            jsonFiles: [{ fileName: 'book_demian_01.json', sizeBytes: 1840, corrupted: false }],
            epubFiles: [{ fileName: 'book_demian_01.epub', sizeBytes: 1482000 }],
            coverFiles: [{ fileName: 'cover_demian.webp', sizeBytes: 38400 }]
          },
          {
            bookId: 'book_karamazov_02',
            title: '카라마조프 가의 형제들 (이상 탐지 샘플)',
            location: 'both',
            progress: '31.5%',
            anomalies: ['DUPLICATE_LOCATION', 'ORPHAN_COVER_REF'],
            isRecordOnly: false,
            cloudCoverFileName: 'cover_karamazov.webp',
            jsonFiles: [{ fileName: 'book_karamazov_02.json', sizeBytes: 2150, corrupted: false }],
            epubFiles: [{ fileName: 'book_karamazov_02.epub', sizeBytes: 4210000 }],
            coverFiles: []
          },
          {
            bookId: 'book_metamorphosis_03',
            title: '변신 (프란츠 카프카 · 보관함)',
            location: 'archive',
            progress: '100.0%',
            anomalies: [],
            isRecordOnly: false,
            cloudCoverFileName: 'cover_metamorphosis.webp',
            jsonFiles: [{ fileName: 'book_metamorphosis_03.json', sizeBytes: 1520, corrupted: false }],
            epubFiles: [{ fileName: 'book_metamorphosis_03.epub', sizeBytes: 980000 }],
            coverFiles: [{ fileName: 'cover_metamorphosis.webp', sizeBytes: 29100 }]
          }
        ],
        orphanFiles: [
          {
            fileName: 'incomplete_upload_99a1.epub.tmp',
            location: 'books',
            sizeBytes: 16384,
            reason: '허용되지 않은 임시 확장자(.tmp)'
          }
        ],
        tombstones: [
          {
            bookId: 'book_old_deleted_88',
            title: '삭제된 샘플 도서 (모비 딕)',
            deletedAt: '2026-12-05T10:15:00.000Z',
            deviceName: 'Galaxy Tab S9'
          },
          {
            bookId: 'book_old_deleted_89',
            title: '테스트용 TXT 문서.txt',
            deletedAt: '2026-12-03T16:40:00.000Z',
            deviceName: '서재 PC (Edge)'
          }
        ]
      },

      user_tablet02: {
        books: [
          {
            bookId: 'book_prince_11',
            title: '어린 왕자 (데모 샘플)',
            location: 'books',
            progress: '48.0%',
            anomalies: [],
            isRecordOnly: false,
            cloudCoverFileName: 'cover_prince.webp',
            jsonFiles: [{ fileName: 'book_prince_11.json', sizeBytes: 1410, corrupted: false }],
            epubFiles: [{ fileName: 'book_prince_11.epub', sizeBytes: 1120000 }],
            coverFiles: [{ fileName: 'cover_prince.webp', sizeBytes: 41200 }]
          },
          {
            bookId: 'book_corrupted_12',
            title: '파손 메타데이터 테스트 도서',
            location: 'books',
            progress: '0.0%',
            anomalies: ['JSON_CORRUPTED', 'EPUB_MISSING'],
            isRecordOnly: false,
            cloudCoverFileName: '',
            jsonFiles: [{ fileName: 'book_corrupted_12.json', sizeBytes: 312, corrupted: true }],
            epubFiles: [],
            coverFiles: []
          }
        ],
        orphanFiles: [],
        tombstones: []
      },

      user_guest03: {
        books: [],
        orphanFiles: [],
        tombstones: []
      }
    },

    sharedFolders: {
      enabled: true,
      folders: [
        {
          id: 'folder_demo_fantasy',
          name: '판타지 & SF 소장본 (데모)',
          path: '/home/demo/books/fantasy',
          enabled: true,
          readable: true,
          allowedDevices: ['*']
        },
        {
          id: 'folder_demo_classics',
          name: '세계 고전 문학 컬렉션 (지정 기기)',
          path: '/home/demo/books/classics',
          enabled: true,
          readable: true,
          allowedDevices: ['dev_demo_tabs9_001', 'dev_demo_ipad_101']
        },
        {
          id: 'folder_demo_restricted',
          name: '권한 점검 테스트 폴더 (오류 샘플)',
          path: '/home/demo/books/restricted',
          enabled: false,
          readable: false,
          error: 'EACCES: 읽기 권한 부족(샘플)',
          allowedDevices: []
        }
      ]
    },

    virtualFsTree: {
      '/': {
        parentPath: null,
        directories: [
          { name: 'home', path: '/home', readable: true },
          { name: 'mnt', path: '/mnt', readable: true },
          { name: 'etc', path: '/etc', readable: false }
        ]
      },
      '/home': {
        parentPath: '/',
        directories: [
          { name: 'demo', path: '/home/demo', readable: true }
        ]
      },
      '/home/demo': {
        parentPath: '/home',
        directories: [
          { name: 'books', path: '/home/demo/books', readable: true },
          { name: 'backups', path: '/home/demo/backups', readable: true }
        ]
      },
      '/home/demo/books': {
        parentPath: '/home/demo',
        directories: [
          { name: 'fantasy', path: '/home/demo/books/fantasy', readable: true },
          { name: 'classics', path: '/home/demo/books/classics', readable: true },
          { name: 'essays', path: '/home/demo/books/essays', readable: true },
          { name: 'restricted', path: '/home/demo/books/restricted', readable: false }
        ]
      },
      '/home/demo/books/fantasy': {
        parentPath: '/home/demo/books',
        directories: []
      },
      '/home/demo/books/classics': {
        parentPath: '/home/demo/books',
        directories: []
      },
      '/home/demo/books/essays': {
        parentPath: '/home/demo/books',
        directories: []
      },
      '/home/demo/backups': {
        parentPath: '/home/demo',
        directories: []
      },
      '/mnt': {
        parentPath: '/',
        directories: [
          { name: 'nas-ebooks', path: '/mnt/nas-ebooks', readable: true }
        ]
      },
      '/mnt/nas-ebooks': {
        parentPath: '/mnt',
        directories: []
      }
    }
  };
}
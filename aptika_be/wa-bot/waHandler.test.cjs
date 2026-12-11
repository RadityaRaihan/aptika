const assert = require('node:assert/strict');
const test = require('node:test');
const { checkGroupAutoReplyTrigger, handleIncomingMessage, stripDecorativeIcons } = require('./waHandler');
const { shouldRateLimitCommand } = require('./commandRateLimiter');
const scheduleService = require('./scheduleService');
const aiService = require('./aiService');
const { buildScheduleCommandHelpText, isDeleteConfirmationReply, formatSingleScheduleItem } = scheduleService;

async function getReply(text, {
    remoteJid = 'test@s.whatsapp.net',
    key = {},
    message = {},
    connectedAccountCommand = false,
} = {}) {
    let reply = '';
    await handleIncomingMessage(
        {
            key: { remoteJid, ...key },
            connectedAccountCommand,
            pushName: 'Rani',
            message: { conversation: text, ...message },
        },
        async (_jid, text) => {
            reply = text;
        }
    );
    return reply;
}

// Ganti Gemini & database dengan stub agar tes tidak memanggil layanan sungguhan
async function withAiStubs({ intent = { intent: 'none' }, aiReply = 'Halo Rani, ada yang bisa aku bantu?' } = {}, fn) {
    const original = {
        interpret: aiService.interpretScheduleIntent,
        handleAiQuery: aiService.handleAiQuery,
        getSchedules: scheduleService.getSchedulesFromDb,
    };
    const calls = { interpret: [], ai: [] };
    scheduleService.getSchedulesFromDb = async () => [];
    aiService.interpretScheduleIntent = async (text) => {
        calls.interpret.push(text);
        return intent;
    };
    aiService.handleAiQuery = async (text) => {
        calls.ai.push(text);
        return aiReply;
    };
    try {
        await fn(calls);
    } finally {
        aiService.interpretScheduleIntent = original.interpret;
        aiService.handleAiQuery = original.handleAiQuery;
        scheduleService.getSchedulesFromDb = original.getSchedules;
    }
}

test('WhatsApp messages without the /aptika keyword are ignored, in personal chats and groups', async () => {
    for (const text of ['hai', 'menu', '/jadwal list', '/menu', 'YA', '/aptikabot menu', '/aptikamenu']) {
        assert.equal(await getReply(text), '', text);
        assert.equal(await getReply(text, { remoteJid: 'test-group@g.us' }), '', text);
    }
});

test('/aptika alone replies with only a short greeting and the general-purpose command', async () => {
    const reply = await getReply('/aptika', { remoteJid: 'greet@s.whatsapp.net' });
    assert.equal(
        reply,
        'Halo *Rani*! Ada yang bisa saya bantu?\n\n' +
            'Perintah serbaguna:\n`/aptika [pertanyaan atau perintah]`\n\n' +
            'Contoh:\n`/aptika jadwal hari ini`\n`/aptika info magang`'
    );
});

test('/aptika /menu shows the full menu with slash commands and no icons', async () => {
    for (const [i, text] of ['/ApTiKa /menu', '/aptika /help'].entries()) {
        // Nomor berbeda tiap pesan agar tidak terkena jeda antar-perintah
        const reply = await getReply(text, { remoteJid: `menu-${i}@s.whatsapp.net` });
        assert.match(reply, /\/aptika \[?jadwal hari ini/);
        assert.match(reply, /\/aptika \/jadwal list/);
        assert.match(reply, /\/aptika \/bot on/);
        assert.doesNotMatch(reply, /!jadwal|!bot|aptikabot/);
        assert.doesNotMatch(reply, /\p{Extended_Pictographic}/u);
    }
});

test('natural language after /aptika is understood by the AI, not by keyword rules', async () => {
    await withAiStubs({}, async (calls) => {
        const reply = await getReply('/aptika halo', { remoteJid: 'test-group@g.us' });
        assert.match(reply, /bantu/i);
        assert.deepEqual(calls.interpret, ['halo']);
        assert.deepEqual(calls.ai, ['halo']);
    });
});

test('"/aptika tambah agenda" without details asks for the missing details', async () => {
    await withAiStubs({ intent: { intent: 'create', clarification: 'Agenda apa yang ingin ditambahkan, tanggal dan jam berapa?' } }, async (calls) => {
        const reply = await getReply('/aptika tambah agenda', { remoteJid: 'create@s.whatsapp.net' });
        assert.match(reply, /Agenda apa yang ingin ditambahkan/);
        assert.deepEqual(calls.ai, []);
    });
});

test('/tambahagenda is routed to the AI as an add-agenda request', async () => {
    await withAiStubs({ intent: { intent: 'create' } }, async (calls) => {
        await getReply('/aptika /tambahagenda rapat SPBE besok', { remoteJid: 'quick-add@s.whatsapp.net' });
        assert.deepEqual(calls.interpret, ['tambah agenda rapat SPBE besok']);
    });
});

test('wrapped /jadwal command is passed to the schedule handler unchanged', async () => {
    const originalHandle = scheduleService.handleScheduleManagementCommand;
    let handledText = '';
    scheduleService.handleScheduleManagementCommand = async (_msg, text) => {
        handledText = text;
        return 'handled';
    };
    try {
        assert.equal(await getReply('/aptika /jadwal list', { remoteJid: 'schedule-command@s.whatsapp.net' }), 'handled');
        assert.equal(handledText, '/jadwal list');
    } finally {
        scheduleService.handleScheduleManagementCommand = originalHandle;
    }

    const help = buildScheduleCommandHelpText();
    assert.match(help, /\/aptika \/jadwal list/);
    assert.doesNotMatch(help, /!jadwal|\[ID/);
});

test('unknown slash commands get a hint instead of being guessed', async () => {
    const reply = await getReply('/aptika /abc', { remoteJid: 'unknown@s.whatsapp.net' });
    assert.match(reply, /tidak dikenal/);
});

test('group trigger helper only accepts /aptika', () => {
    const msg = { key: { remoteJid: 'test-group@g.us' }, message: {} };
    assert.equal(checkGroupAutoReplyTrigger(msg, '/aptika info magang').shouldReply, true);
    assert.equal(checkGroupAutoReplyTrigger(msg, '/aptikabot info magang').shouldReply, false);
    assert.equal(checkGroupAutoReplyTrigger(msg, '@aptika info magang').shouldReply, false);
});

test('connected-account commands still require the keyword', async () => {
    const key = { fromMe: true };
    assert.equal(await getReply('/menu', { remoteJid: 'owner@s.whatsapp.net', key, connectedAccountCommand: true }), '');
    assert.match(
        await getReply('/aptika /menu', { remoteJid: 'owner@s.whatsapp.net', key, connectedAccountCommand: true }),
        /\/jadwal list/
    );
});

test('group bot mode control requires the keyword and still checks admin authorization', async () => {
    const originalVerify = scheduleService.verifySenderAuthorization;
    let checks = 0;
    scheduleService.verifySenderAuthorization = async () => {
        checks += 1;
        return { authorized: false, error: 'admin required' };
    };
    try {
        assert.equal(await getReply('/bot off', { remoteJid: 'mode-control@g.us' }), '');
        assert.equal(checks, 0);
        assert.equal(await getReply('/aptika /bot off', { remoteJid: 'mode-control@g.us' }), 'admin required');
        assert.equal(checks, 1);
    } finally {
        scheduleService.verifySenderAuthorization = originalVerify;
    }
});

test('web-chat simulation works without the WhatsApp keyword', async () => {
    const reply = await getReply('/menu', { remoteJid: 'web-dashboard@aptika' });
    assert.match(reply, /\/jadwal list/);
});

test('schedule items use the plain four-line format without ID or number', () => {
    const text = formatSingleScheduleItem({
        id: 1,
        waktu: 'Pk. 08.00 - 09.00 WIB',
        kegiatan: 'Apel Pagi & Briefing Kinerja Bidang Aptika',
        lokasi: 'Lokasi : Halaman & RR Bidang Aptika',
        peserta: 'Seluruh Pegawai Bidang Aptika',
    });
    assert.equal(
        text,
        'Pk. 08.00 - 09.00 WIB\nApel Pagi & Briefing Kinerja Bidang Aptika\nLokasi : Halaman & RR Bidang Aptika\nPeserta : Seluruh Pegawai Bidang Aptika'
    );
});

test('replies are stripped of icons and schedule ID markers', () => {
    assert.equal(stripDecorativeIcons('✅ Jadwal *[ID: 3] Rapat* tersimpan 👋'), 'Jadwal *Rapat* tersimpan');
    assert.equal(stripDecorativeIcons('1️⃣ Lihat jadwal'), '1 Lihat jadwal');
});

test('delete confirmations accept /ya and /batal and bypass the cooldown only when pending', () => {
    for (const text of ['YA', '/ya', 'BATAL', '/batal']) assert.equal(isDeleteConfirmationReply(text), true, text);
    assert.equal(isDeleteConfirmationReply('mungkin'), false);

    assert.equal(shouldRateLimitCommand('/ya', true, true), false);
    assert.equal(shouldRateLimitCommand('/jadwal hapus 12', true, false), true);
    assert.equal(shouldRateLimitCommand('jadwal hari ini', false, false), false);
});

test('dashboard automations answer before the AI, without hijacking schedule changes', async () => {
    const { findAutomationReply } = require('./waHandler');
    const rules = [
        { keyword: 'kerja', reply: 'umum' },
        { keyword: 'Jam Kerja', reply: 'spesifik' },
    ];
    assert.equal(findAutomationReply('JAM KERJA?', rules), 'spesifik');
    assert.equal(findAutomationReply('kak, jam kerja kantor berapa?', rules), 'spesifik');
    assert.equal(findAutomationReply('pekerjaan hari ini', rules), null);
    assert.equal(findAutomationReply('tambah agenda sosialisasi jam kerja besok', rules), null);
    assert.equal(findAutomationReply('jadwal hari ini', rules), null);

    const { addAutomation, deleteAutomation } = require('./waHandler');
    const rule = addAutomation('kata kunci uji otomatis', 'Balasan uji otomatis');
    try {
        await withAiStubs({}, async (calls) => {
            assert.equal(
                await getReply('/aptika kata kunci uji otomatis', { remoteJid: 'auto@s.whatsapp.net' }),
                'Balasan uji otomatis'
            );
            assert.equal(await getReply('kata kunci uji otomatis', { remoteJid: 'auto@s.whatsapp.net' }), '');
            assert.equal(calls.interpret.length + calls.ai.length, 0);
        });
    } finally {
        deleteAutomation(rule.id);
    }
});

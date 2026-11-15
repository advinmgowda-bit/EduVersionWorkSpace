const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

let materials = [];
let archived = [];
let activities = [];

let currentPage = 'dashboard';

let viewMode = localStorage.getItem('ev-view') || 'grid';

const favs = new Set(
    JSON.parse(localStorage.getItem('ev-favorites') || '[]')
);


const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
}[c]));


const dateText = s => {
    if (!s) return 'Date unavailable';

    const d = new Date(String(s).replace(' ', 'T') + 'Z');

    return isNaN(d)
        ? String(s)
        : d.toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'short',
            year: 'numeric'
        });
};


const toast = (msg, error = false) => {
    const n = document.createElement('div');

    n.className = 'toast' + (error ? ' error' : '');
    n.textContent = msg;

    $('#toastStack').append(n);

    setTimeout(() => n.remove(), 3200);
};


async function api(url, opts = {}) {
    const r = await fetch(url, opts);

    let data = {};

    try {
        data = await r.json();
    } catch {}

    if (!r.ok) {
        throw new Error(data.error || 'Something went wrong.');
    }

    return data;
}


// NAVIGATION

function go(page) {
    currentPage = page;

    $$('.page').forEach(p => {
        p.classList.toggle('active', p.id === 'page-' + page);
    });

    $$('.nav-item[data-page]').forEach(b => {
        b.classList.toggle('active', b.dataset.page === page);
    });

    $('#pageCrumb').textContent = ({
        dashboard: 'Overview',
        library: 'My library',
        upload: 'Upload center',
        archive: 'Archived',
        activity: 'Activity log',
        settings: 'Preferences'
    })[page] || 'Overview';

    $('#sidebar').classList.remove('open');
    $('#scrim').classList.remove('show');

    if (page === 'library') renderLibrary();
    if (page === 'archive') renderArchive();
    if (page === 'activity') renderActivity();

    window.scrollTo({
        top: 0,
        behavior: 'smooth'
    });
}


$$('[data-page]').forEach(b => {
    b.addEventListener('click', () => go(b.dataset.page));
});


$$('[data-go]').forEach(b => {
    b.addEventListener('click', () => go(b.dataset.go));
});


$('#mobileMenu').onclick = () => {
    $('#sidebar').classList.add('open');
    $('#scrim').classList.add('show');
};


$('#scrim').onclick = () => {
    $('#sidebar').classList.remove('open');
    $('#scrim').classList.remove('show');
};


// THEME

function setTheme(dark) {
    document.body.classList.toggle('dark', dark);

    localStorage.setItem(
        'ev-theme',
        dark ? 'dark' : 'light'
    );

    $('#themeToggle').textContent = dark ? '☾' : '☼';
}


setTheme(localStorage.getItem('ev-theme') === 'dark');


$('#themeToggle').onclick = () => {
    setTheme(!document.body.classList.contains('dark'));
};


$('#settingsTheme').onclick = () => {
    setTheme(!document.body.classList.contains('dark'));
};


$('#footerYear').textContent = new Date().getFullYear();

$('#defaultView').value = viewMode;


$('#defaultView').onchange = e => {
    viewMode = e.target.value;

    localStorage.setItem('ev-view', viewMode);

    renderLibrary();
};


// MATERIAL HELPERS

function fileExt(m) {
    const f = m.filename || m.filepath || '';

    return (f.split('.').pop() || 'FILE')
        .toUpperCase()
        .slice(0, 4);
}


function card(m, isArchived = false) {
    const id = Number(m.id);
    const fav = favs.has(id);

    return `
    <article class="material-card">

        <div class="material-top">

            <span class="material-type">
                ${esc(fileExt(m))}
            </span>

            <button
                class="favorite-btn ${fav ? 'fav' : ''}"
                data-fav="${id}"
                title="${fav ? 'Remove favorite' : 'Add favorite'}"
            >
                ${fav ? '★' : '☆'}
            </button>

        </div>

        <h3 title="${esc(m.title)}">
            ${esc(m.title)}
        </h3>

        <div class="material-course">
            ${esc(m.course)} · ${esc(m.subject)}
        </div>

        <div class="material-tags">

            <span class="tag">${esc(m.subject)}</span>

            <span class="tag">
                v${esc(m.version_number || '1.0')}
            </span>

            <span class="tag">
                ${isArchived ? 'Archived' : 'Active'}
            </span>

        </div>

        <div class="material-bottom">

            <small>${dateText(m.created_at)}</small>

            <div class="material-actions">

                ${
                    isArchived
                    ? `<button class="mini-action" data-restore="${id}">Restore</button>`
                    : `
                        <button class="mini-action" data-history="${id}">Versions</button>
                        <button class="mini-action" data-edit="${id}">Edit</button>
                        <button class="mini-action" data-more="${id}">•••</button>
                    `
                }

            </div>

        </div>

    </article>
    `;
}


// CARD EVENTS

function bindCards(root) {

    root.querySelectorAll('[data-fav]').forEach(b => {

        b.onclick = () => {

            const id = Number(b.dataset.fav);

            favs.has(id)
                ? favs.delete(id)
                : favs.add(id);

            localStorage.setItem(
                'ev-favorites',
                JSON.stringify([...favs])
            );

            renderLibrary();
            renderRecent();
        };

    });


    root.querySelectorAll('[data-history]').forEach(b => {
        b.onclick = () => showHistory(Number(b.dataset.history));
    });


    root.querySelectorAll('[data-edit]').forEach(b => {
        b.onclick = () => showEdit(Number(b.dataset.edit));
    });


    root.querySelectorAll('[data-more]').forEach(b => {
        b.onclick = () => showActions(Number(b.dataset.more));
    });


    root.querySelectorAll('[data-restore]').forEach(b => {
        b.onclick = () => restore(Number(b.dataset.restore));
    });

}


// LIBRARY

function renderLibrary() {

    const q = ($('#librarySearch').value || '').toLowerCase();

    const course = $('#courseFilter').value;
    const subject = $('#subjectFilter').value;
    const sort = $('#sortSelect').value;

    let arr = materials.filter(m => {

        const matchesSearch =
            `${m.title} ${m.course} ${m.subject}`
            .toLowerCase()
            .includes(q);

        return matchesSearch
            && (!course || m.course === course)
            && (!subject || m.subject === subject);

    });


    arr.sort((a, b) => {

        if (sort === 'oldest') return a.id - b.id;
        if (sort === 'title') return a.title.localeCompare(b.title);
        if (sort === 'course') return a.course.localeCompare(b.course);

        return b.id - a.id;

    });


    $('#materialsGrid').classList.toggle(
        'list-mode',
        viewMode === 'list'
    );


    $('#materialsGrid').innerHTML = arr.map(m => card(m)).join('');


    $('#resultCount').textContent =
        `${arr.length} material${arr.length === 1 ? '' : 's'} found`;


    $('#libraryEmpty').classList.toggle(
        'hidden',
        arr.length > 0
    );


    bindCards($('#materialsGrid'));

}


// ARCHIVE

function renderArchive() {

    const el = $('#archivedGrid');

    el.innerHTML = archived.map(m => card(m, true)).join('');

    $('#archiveEmpty').classList.toggle(
        'hidden',
        archived.length > 0
    );

    bindCards(el);

}


// RECENT MATERIALS

function renderRecent() {

    const arr = [...materials]
        .sort((a, b) => b.id - a.id)
        .slice(0, 4);


    $('#recentList').innerHTML = arr.length
        ? arr.map(m => `

            <div class="recent-item">

                <span class="file-icon">
                    ${esc(fileExt(m))}
                </span>

                <div class="recent-meta">

                    <b>${esc(m.title)}</b>

                    <small>
                        ${esc(m.course)} ·
                        ${esc(m.subject)} ·
                        ${dateText(m.created_at)}
                    </small>

                </div>

                <span class="recent-version">
                    v${esc(m.version_number || '1.0')}
                </span>

            </div>

        `).join('')

        : '<div class="loading">Your library is waiting for its first resource.</div>';

}


// SUBJECT CHART

function renderSubjects(rows) {

    const max = Math.max(1, ...rows.map(x => x.total));

    $('#subjectChart').innerHTML = rows.length

        ? rows.slice(0, 5).map(x => `

            <div class="subject-row">

                <span class="subject-name" title="${esc(x.subject)}">
                    ${esc(x.subject)}
                </span>

                <div class="bar-track">
                    <div
                        class="bar-fill"
                        style="width:${Math.max(5, x.total / max * 100)}%"
                    ></div>
                </div>

                <b>${x.total}</b>

            </div>

        `).join('')

        : '<div class="loading">No subject data yet.</div>';

}


// ACTIVITY

function renderActivity() {

    const el = $('#activityList');

    el.innerHTML = activities.length

        ? activities.map(a => `

            <div class="activity-item">

                <span class="activity-dot">↻</span>

                <div class="activity-copy">

                    <b>${esc(a.title)}</b>

                    <p>
                        ${esc(a.course)} ·
                        ${esc(a.subject)} ·
                        Version ${esc(a.version_number)}
                    </p>

                </div>

                <span class="activity-time">
                    ${dateText(a.created_at)}
                </span>

            </div>

        `).join('')

        : '<div class="loading">No activity to show yet.</div>';

}


// FILTERS

function fillFilters() {

    const oldC = $('#courseFilter').value;
    const oldS = $('#subjectFilter').value;

    const courses = [
        ...new Set(materials.map(m => m.course).filter(Boolean))
    ].sort();

    const subjects = [
        ...new Set(materials.map(m => m.subject).filter(Boolean))
    ].sort();


    $('#courseFilter').innerHTML =
        '<option value="">All courses</option>' +
        courses.map(x => `<option>${esc(x)}</option>`).join('');


    $('#subjectFilter').innerHTML =
        '<option value="">All subjects</option>' +
        subjects.map(x => `<option>${esc(x)}</option>`).join('');


    $('#courseFilter').value = oldC;
    $('#subjectFilter').value = oldS;

}


// LOAD ALL DATA

async function loadAll() {

    try {

        [materials, archived, activities] = await Promise.all([

            api('/api/materials'),

            api('/api/materials/archived'),

            api('/api/activity')

        ]);


        materials = Array.isArray(materials) ? materials : [];
        archived = Array.isArray(archived) ? archived : [];
        activities = Array.isArray(activities) ? activities : [];


        $('#statMaterials').textContent = materials.length;

        $('#statCourses').textContent =
            new Set(materials.map(m => m.course)).size;

        $('#statVersions').textContent = '—';

        $('#statArchived').textContent = archived.length;

        $('#navMaterialCount').textContent = materials.length;


        fillFilters();

        populateExistingMaterials();

        renderRecent();

        renderLibrary();

        renderArchive();

        renderActivity();


        try {

            const [subjects, versionCounts] = await Promise.all([

                api('/api/analytics/subjects'),

                Promise.all(
                    materials.map(m =>
                        api(`/api/materials/${m.id}/versions`)
                            .catch(() => [])
                    )
                )

            ]);


            renderSubjects(subjects);

            $('#statVersions').textContent =
                versionCounts.reduce((n, v) => n + v.length, 0);

        } catch {

            renderSubjects([]);

            $('#statVersions').textContent = '—';

        }

    } catch (e) {

        toast('Could not load workspace: ' + e.message, true);

    }

}


// MODAL

function modal(title, kicker, body) {

    $('#modalTitle').textContent = title;

    $('#modalKicker').textContent = kicker;

    $('#modalBody').innerHTML = body;

    $('#modalBackdrop').classList.remove('hidden');

}


function closeModal() {
    $('#modalBackdrop').classList.add('hidden');
}


$('#modalClose').onclick = closeModal;


$('#modalBackdrop').onclick = e => {

    if (e.target === $('#modalBackdrop')) {
        closeModal();
    }

};


// VERSION HISTORY

function showHistory(id) {

    const m = materials.find(x => Number(x.id) === id);

    if (!m) return;


    modal(
        'Version history',
        'REVISION TRAIL',
        '<div class="loading">Loading versions…</div>'
    );


    api(`/api/materials/${id}/versions`)

        .then(v => {

            $('#modalBody').innerHTML = v.length

                ? v.map(x => `

                    <div class="version-row">

                        <span class="version-mark">
                            v${esc(x.version_number)}
                        </span>

                        <div class="version-info">

                            <b>
                                Version ${esc(x.version_number)}

                                ${
                                    Number(x.is_active)
                                    ? '<span class="current-pill">CURRENT</span>'
                                    : ''
                                }

                            </b>

                            <small>
                                ${esc(x.change_description || 'No change note')}
                                · ${dateText(x.created_at)}
                            </small>

                        </div>

                        <a
                            class="mini-action"
                            href="/uploads/${encodeURIComponent(x.filepath || '')}"
                            target="_blank"
                        >
                            Download
                        </a>

                    </div>

                `).join('')

                : '<div class="loading">No versions found.</div>';

        })

        .catch(e => toast(e.message, true));

}


// EDIT MATERIAL

function showEdit(id) {

    const m = materials.find(x => Number(x.id) === id);

    if (!m) return;


    modal(
        'Edit material',
        'UPDATE DETAILS',

        `
        <form id="editForm">

            <label class="modal-field">
                Title
                <input name="title" required value="${esc(m.title)}">
            </label>

            <label class="modal-field">
                Course
                <input name="course" required value="${esc(m.course)}">
            </label>

            <label class="modal-field">
                Subject
                <input name="subject" required value="${esc(m.subject)}">
            </label>

            <div class="modal-actions">

                <button type="button" class="secondary-btn" id="cancelModal">
                    Cancel
                </button>

                <button class="primary-btn">
                    Save changes
                </button>

            </div>

        </form>
        `
    );


    $('#cancelModal').onclick = closeModal;


    $('#editForm').onsubmit = async e => {

        e.preventDefault();

        const d = Object.fromEntries(new FormData(e.target));

        try {

            await api(`/api/materials/${id}`, {

                method: 'PUT',

                headers: {
                    'Content-Type': 'application/json'
                },

                body: JSON.stringify(d)

            });


            closeModal();

            toast('Material details updated');

            await loadAll();

        } catch (err) {

            toast(err.message, true);

        }

    };

}


// QUICK ACTIONS

function showActions(id) {

    const m = materials.find(x => Number(x.id) === id);

    if (!m) return;


    modal(
        'Manage material',
        'QUICK ACTIONS',

        `
        <p style="font-size:11px;color:var(--muted)">
            ${esc(m.title)}
        </p>

        <div class="modal-actions" style="justify-content:flex-start;flex-wrap:wrap">

            <button class="secondary-btn" id="actVersion">
                ＋ Add new version
            </button>

            <button class="secondary-btn" id="actArchive">
                Archive
            </button>

            <button class="secondary-btn" id="actDelete">
                Delete permanently
            </button>

        </div>
        `
    );


    $('#actVersion').onclick = () => showNewVersion(m);

    $('#actArchive').onclick = () => archive(id);

    $('#actDelete').onclick = () => deleteMaterial(id);

}


// ADD VERSION FROM LIBRARY

function showNewVersion(m) {

    modal(
        'Add a new version',
        'KEEP THE REVISION TRAIL',

        `
        <form id="versionForm">

            <label class="modal-field">
                Version number
                <input name="version" required placeholder="e.g. 2.0">
            </label>

            <label class="modal-field">
                Change note
                <input name="description" placeholder="What changed?">
            </label>

            <label class="modal-field">
                New file
                <input
                    name="file"
                    type="file"
                    accept=".pdf,.doc,.docx,.ppt,.pptx"
                    required
                >
            </label>

            <div class="modal-actions">

                <button type="button" class="secondary-btn" id="cancelModal">
                    Cancel
                </button>

                <button class="primary-btn">
                    Upload version
                </button>

            </div>

        </form>
        `
    );


    $('#cancelModal').onclick = closeModal;


    $('#versionForm').onsubmit = async e => {

        e.preventDefault();

        try {

            await api(`/api/materials/${m.id}/versions`, {

                method: 'POST',

                body: new FormData(e.target)

            });


            closeModal();

            toast('New version added');

            await loadAll();

        } catch (err) {

            toast(err.message, true);

        }

    };

}


// ARCHIVE

async function archive(id) {

    if (!confirm('Move this material to the archive?')) return;

    try {

        await api(`/api/materials/${id}/archive`, {
            method: 'POST'
        });

        closeModal();

        toast('Material archived');

        await loadAll();

    } catch (e) {

        toast(e.message, true);

    }

}


// RESTORE

async function restore(id) {

    try {

        await api(`/api/materials/${id}/restore`, {
            method: 'POST'
        });

        toast('Material restored');

        await loadAll();

    } catch (e) {

        toast(e.message, true);

    }

}


// DELETE

async function deleteMaterial(id) {

    if (!confirm('Delete this material and all its uploaded versions permanently?')) {
        return;
    }

    try {

        await api(`/api/materials/${id}`, {
            method: 'DELETE'
        });

        closeModal();

        toast('Material deleted');

        await loadAll();

    } catch (e) {

        toast(e.message, true);

    }

}


// ======================================
// NEW UPLOAD AND VERSION MANAGEMENT
// ======================================


// NORMALIZE TITLES

function normalizeTitle(title) {

    return String(title || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');

}


// POPULATE EXISTING MATERIAL DROPDOWN

function populateExistingMaterials() {

    const select = $('#existingMaterial');

    const previous = select.value;

    select.innerHTML = '<option value="">Choose a material</option>';


    materials.forEach(m => {

        const option = document.createElement('option');

        option.value = m.id;

        option.textContent =
            `${m.title} · ${m.course} · ${m.subject}`;

        select.appendChild(option);

    });


    if ([...select.options].some(o => o.value === previous)) {

        select.value = previous;

    }

}


// CALCULATE NEXT VERSION

function nextVersionNumber(current) {

    const parts = String(current || '1.0').split('.');

    const last = parts.length - 1;

    const number = Number(parts[last]);

    if (!Number.isFinite(number)) {
        return '1.1';
    }

    parts[last] = String(number + 1);

    return parts.join('.');

}


// UPDATE VERSION NUMBER

async function updateVersionNumber() {

    const id = $('#existingMaterial').value;

    if (!id) {

        $('#uploadVersion').value = '';

        return;

    }


    try {

        const versions = await api(
            `/api/materials/${id}/versions`
        );


        if (versions.length) {

            $('#uploadVersion').value =
                nextVersionNumber(versions[0].version_number);

        } else {

            $('#uploadVersion').value = '1.0';

        }

    } catch (error) {

        toast(
            'Could not check existing versions: ' + error.message,
            true
        );

    }

}


// CHANGE UPLOAD MODE

async function updateUploadMode() {

    const mode = $('#uploadMode').value;

    const isVersion = mode === 'version';


    $('#existingMaterialField').classList.toggle(
        'hidden',
        !isVersion
    );


    $('#titleField').classList.toggle(
        'hidden',
        isVersion
    );


    $('#courseField').classList.toggle(
        'hidden',
        isVersion
    );


    $('#subjectField').classList.toggle(
        'hidden',
        isVersion
    );


    $('#uploadTitle').required = !isVersion;

    $('#uploadForm [name="course"]').required = !isVersion;

    $('#uploadForm [name="subject"]').required = !isVersion;

    $('#existingMaterial').required = isVersion;


    $('#uploadSubmit').innerHTML = isVersion

        ? 'Upload new version <span>→</span>'

        : 'Upload material <span>→</span>';


    if (isVersion) {

        await updateVersionNumber();

    } else {

        $('#uploadVersion').value = '1.0';

    }

}


// MODE CHANGE EVENT

$('#uploadMode').addEventListener('change', updateUploadMode);


// EXISTING MATERIAL SELECTION

$('#existingMaterial').addEventListener(
    'change',
    updateVersionNumber
);


// AUTOMATIC EXISTING TITLE DETECTION

$('#uploadTitle').addEventListener('input', e => {

    const typedTitle = normalizeTitle(e.target.value);

    if (!typedTitle) return;


    const matches = materials.filter(m =>
        normalizeTitle(m.title) === typedTitle
    );


    if (matches.length === 0) return;


    $('#uploadMode').value = 'version';

    populateExistingMaterials();


    if (matches.length === 1) {

        $('#existingMaterial').value = matches[0].id;

        updateUploadMode();

        toast(
            `Existing material detected: ${matches[0].title}. Adding a new version.`
        );

    } else {

        updateUploadMode();

        toast(
            'This title matches multiple materials. Select the correct one from the dropdown.'
        );

    }

});


// MAIN UPLOAD FORM

$('#uploadForm').onsubmit = async e => {

    e.preventDefault();

    const btn = $('#uploadSubmit');

    const mode = $('#uploadMode').value;


    if (mode === 'version' && !$('#existingMaterial').value) {

        toast('Please select an existing material.', true);

        return;

    }


    btn.disabled = true;

    btn.textContent = 'Uploading…';


    try {

        const formData = new FormData(e.target);

        let endpoint = '/api/materials';


        if (mode === 'version') {

            const materialId = $('#existingMaterial').value;

            endpoint = `/api/materials/${materialId}/versions`;

            formData.delete('title');

            formData.delete('course');

            formData.delete('subject');

        }


        await api(endpoint, {

            method: 'POST',

            body: formData

        });


        e.target.reset();

        $('#fileSelected').textContent = '';

        $('#uploadMode').value = 'new';

        await updateUploadMode();


        toast(
            mode === 'version'
                ? 'New version uploaded successfully!'
                : 'New material uploaded successfully!'
        );


        await loadAll();

        go('library');


    } catch (err) {

        toast(err.message, true);

    } finally {

        btn.disabled = false;

        btn.innerHTML = $('#uploadMode').value === 'version'

            ? 'Upload new version <span>→</span>'

            : 'Upload material <span>→</span>';

    }

};


// FILE SELECTION

$('#fileInput').onchange = e => {

    $('#fileSelected').textContent =
        e.target.files[0]?.name || '';

};


const dz = $('#dropzone');


['dragenter', 'dragover'].forEach(t => {

    dz.addEventListener(t, e => {

        e.preventDefault();

        dz.classList.add('dragover');

    });

});


['dragleave', 'drop'].forEach(t => {

    dz.addEventListener(t, e => {

        e.preventDefault();

        dz.classList.remove('dragover');

    });

});


dz.addEventListener('drop', e => {

    const f = e.dataTransfer.files[0];

    if (f) {

        $('#fileInput').files = e.dataTransfer.files;

        $('#fileSelected').textContent = f.name;

    }

});


// SEARCH AND FILTERS

[
    'librarySearch',
    'courseFilter',
    'subjectFilter',
    'sortSelect'
].forEach(id => {

    $('#' + id).addEventListener('input', renderLibrary);

});


$('#globalSearch').addEventListener('input', e => {

    if (e.target.value) {

        go('library');

        $('#librarySearch').value = e.target.value;

        renderLibrary();

    }

});


$('#globalSearch').addEventListener('keydown', e => {

    if (e.key === 'Enter') {
        go('library');
    }

});


document.addEventListener('keydown', e => {

    if (
        e.key === '/'
        && !['INPUT', 'TEXTAREA'].includes(
            document.activeElement.tagName
        )
    ) {

        e.preventDefault();

        $('#globalSearch').focus();

    }


    if (e.key === 'Escape') {
        closeModal();
    }

});


// GRID AND LIST VIEW

$('#gridView').onclick = () => {

    viewMode = 'grid';

    localStorage.setItem('ev-view', viewMode);

    $('#gridView').classList.add('selected');

    $('#listView').classList.remove('selected');

    renderLibrary();

};


$('#listView').onclick = () => {

    viewMode = 'list';

    localStorage.setItem('ev-view', viewMode);

    $('#listView').classList.add('selected');

    $('#gridView').classList.remove('selected');

    renderLibrary();

};


if (viewMode === 'list') {

    $('#listView').classList.add('selected');

    $('#gridView').classList.remove('selected');

}


// EXPORT CSV

$('#exportBtn').onclick = () => {

    const rows = [

        ['Title', 'Course', 'Subject', 'Version', 'Filename'],

        ...materials.map(m => [
            m.title,
            m.course,
            m.subject,
            m.version_number,
            m.filename
        ])

    ];


    const csv = rows.map(r =>

        r.map(x =>
            '"' + String(x ?? '').replace(/"/g, '""') + '"'
        ).join(',')

    ).join('\n');


    const a = document.createElement('a');

    a.href = URL.createObjectURL(
        new Blob([csv], { type: 'text/csv' })
    );

    a.download = 'eduversion-library.csv';

    a.click();

    URL.revokeObjectURL(a.href);

    toast('Library exported as CSV');

};


// HELP BUTTON

$('#helpBtn').onclick = () => {

    modal(

        'A few helpful shortcuts',

        'QUICK GUIDE',

        `

        <div class="version-row">

            <span class="version-mark">/</span>

            <div class="version-info">

                <b>Quick search</b>

                <small>Press / to jump to the search field.</small>

            </div>

        </div>


        <div class="version-row">

            <span class="version-mark">★</span>

            <div class="version-info">

                <b>Favorites</b>

                <small>Tap the star on a material to save it in this browser.</small>

            </div>

        </div>


        <div class="version-row">

            <span class="version-mark">⇩</span>

            <div class="version-info">

                <b>Export</b>

                <small>Export your active library metadata as a CSV file.</small>

            </div>

        </div>


        <div class="version-row">

            <span class="version-mark">↻</span>

            <div class="version-info">

                <b>Versions</b>

                <small>Use Versions to inspect and download earlier files.</small>

            </div>

        </div>

        `

    );

};


// START APPLICATION

loadAll();
process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_KEY = process.env.SUPABASE_KEY || 'test-anon-key';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-unit-tests-only';

const test = require('node:test');
const assert = require('node:assert/strict');

const { supabase } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');
const dashboardController = require('../controllers/dashboardController');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createTableQuery(rows = []) {
  const q = {
    select() { return q; },
    eq() { return q; },
    gte() { return q; },
    lte() { return q; },
    in() { return q; },
    order() { return q; },
    limit() { return q; },
    then(resolve, reject) {
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    },
  };
  return q;
}

test('dashboardController.getSummary returns formatted teacher assignments for Subject schedules', async () => {
  const origFrom = supabase.from;
  const origGetAssignments = supabaseService.getTeacherAssignments;
  const origGetAllRows = supabaseService.getAllRows;
  const origAttachDevice = supabaseService.attachAttendanceDeviceDetails;

  supabase.from = (table) => {
    if (table === 'sections') return createTableQuery([{ id: 5, name: 'Rose', grade_level: '11' }]);
    return createTableQuery([]);
  };
  supabaseService.getAllRows = async () => [];
  supabaseService.attachAttendanceDeviceDetails = async (rows) => rows;
  supabaseService.getTeacherAssignments = async () => [
    {
      id: 12,
      section_id: 5,
      subject_name: 'Chemistry',
      day: 'Mon, Wed, Fri',
      start_time: '08:00:00',
      late_after: '08:15:00',
      end_time: '09:00:00',
      sections: { id: 5, name: 'Rose', grade_level: '11' },
    },
  ];

  try {
    const req = { user: { id: 7, role: 'Teacher' }, query: {} };
    const res = createMockRes();
    await dashboardController.getSummary(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200);
    assert.ok(Array.isArray(res.body.assignments));
    assert.equal(res.body.assignments.length, 1);
    assert.deepEqual(res.body.assignments[0], {
      id: 12,
      assignment_id: 12,
      section_id: 5,
      section_name: 'Rose',
      grade_level: '11',
      subject_name: 'Chemistry',
      day: 'Mon, Wed, Fri',
      start_time: '08:00:00',
      late_after: '08:15:00',
      end_time: '09:00:00',
    });
  } finally {
    supabase.from = origFrom;
    supabaseService.getTeacherAssignments = origGetAssignments;
    supabaseService.getAllRows = origGetAllRows;
    supabaseService.attachAttendanceDeviceDetails = origAttachDevice;
  }
});

test('dashboardController.getSummary returns empty assignments array when teacher has no schedules', async () => {
  const origGetAssignments = supabaseService.getTeacherAssignments;
  supabaseService.getTeacherAssignments = async () => [];

  try {
    const req = { user: { id: 7, role: 'Teacher' }, query: {} };
    const res = createMockRes();
    await dashboardController.getSummary(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.assignments, []);
  } finally {
    supabaseService.getTeacherAssignments = origGetAssignments;
  }
});

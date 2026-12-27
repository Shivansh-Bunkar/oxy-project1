import React, { useState, useEffect, useMemo } from 'react';
import { db } from './firebase';
import {
  doc,
  setDoc,
  getDoc,
  collection,
  query,
  where,
  onSnapshot,
  serverTimestamp
} from 'firebase/firestore';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import './App.css';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const createEmptyWeek = () =>
  DAYS.reduce((acc, day) => {
    acc[day] = { tasks: '', hours: '', blockers: '', status: 'In Progress' };
    return acc;
  }, {});

export default function App() {
  const [viewMode, setViewMode] = useState('employee');

  const [userId, setUserId] = useState(() => localStorage.getItem('emp_id') || '');
  const [userName, setUserName] = useState(() => localStorage.getItem('emp_name') || '');
  const [department, setDepartment] = useState(() => localStorage.getItem('emp_dept') || 'Operations');
  const [weekId, setWeekId] = useState('2026-W52');

  const [selectedDay, setSelectedDay] = useState('Monday');
  const [reportData, setReportData] = useState(createEmptyWeek);
  const [syncStatus, setSyncStatus] = useState('Idle');

  const [allReports, setAllReports] = useState([]);
  const [deptFilter, setDeptFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedRowId, setExpandedRowId] = useState(null);
  // Load individual employee week data from Firestore
  useEffect(() => {
    const cleanId = userId.trim().toUpperCase();

    const fetchUserReport = async () => {
      if (!cleanId || !weekId) {
        setReportData(createEmptyWeek());
        setSyncStatus('Enter Employee ID');
        return;
      }

      setSyncStatus('Loading...');
      try {
        const docRef = doc(db, 'weekly_reports', `${weekId}_${cleanId}`);
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          const data = snap.data();
          setReportData({ ...createEmptyWeek(), ...data.days });
          if (data.userName) {
            setUserName((prev) => prev || data.userName);
          }
          if (data.department) {
            setDepartment(data.department);
          }
        } else {
          setReportData(createEmptyWeek());
        }
        setSyncStatus('Synced');
      } catch (err) {
        console.error(err);
        setSyncStatus('Firebase Error');
      }
    };

    fetchUserReport();
  }, [userId, weekId]);


  useEffect(() => {
    if (!weekId) return;

    const q = query(collection(db, 'weekly_reports'), where('weekId', '==', weekId));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        setAllReports(list);
      },
      (err) => {
        console.error('Firestore listener error:', err);
      }
    );

    return () => unsubscribe();
  }, [weekId]);

  const handleSaveToCloud = async () => {
    const cleanId = userId.trim().toUpperCase();
    const cleanName = userName.trim();

    if (!cleanId || !cleanName) {
      alert('Please enter both your Employee ID and Full Name before saving.');
      return;
    }

    setSyncStatus('Saving...');
    const totalHours = DAYS.reduce((sum, d) => sum + (parseFloat(reportData[d]?.hours) || 0), 0);

    try {
      await setDoc(
        doc(db, 'weekly_reports', `${weekId}_${cleanId}`),
        {
          userId: cleanId,
          userName: cleanName,
          department,
          weekId,
          totalHours,
          days: reportData,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setSyncStatus('Saved ✓');
    } catch (err) {
      console.error(err);
      setSyncStatus('Error saving');
    }
  };

  const handleFieldChange = (field, value) => {
    setSyncStatus('Unsaved changes');
    setReportData((prev) => ({
      ...prev,
      [selectedDay]: { ...prev[selectedDay], [field]: value },
    }));
  };

  const filteredReports = useMemo(() => {
    return allReports.filter((r) => {
      const matchesDept = deptFilter === 'All' || r.department === deptFilter;
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        r.userName?.toLowerCase().includes(q) || r.userId?.toLowerCase().includes(q);
      return matchesDept && matchesSearch;
    });
  }, [allReports, deptFilter, searchQuery]);

  const dashboardStats = useMemo(() => {
    const totalStaff = filteredReports.length;
    const totalHours = filteredReports.reduce((sum, r) => sum + (Number(r.totalHours) || 0), 0);
    const activeBlockers = filteredReports.reduce((count, r) => {
      const hasBlocker = DAYS.some((d) => r.days?.[d]?.blockers?.trim());
      return count + (hasBlocker ? 1 : 0);
    }, 0);
    return { totalStaff, totalHours, activeBlockers };
  }, [filteredReports]);

  const exportTeamCSV = () => {
    const headers = [
      'Employee ID',
      'Name',
      'Department',
      'Week',
      'Total Hours',
      ...DAYS.map((d) => `${d} Tasks`),
    ];
    const rows = filteredReports.map((rep) => [
      rep.userId,
      `"${rep.userName}"`,
      rep.department,
      rep.weekId,
      rep.totalHours || 0,
      ...DAYS.map((d) => `"${(rep.days?.[d]?.tasks || '').replace(/"/g, '""')}"`),
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Team_Weekly_Report_${weekId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportDailyBulkPDF = () => {
    const pdf = new jsPDF('landscape');
    pdf.setFontSize(16);
    pdf.text(`Daily Team Report — ${selectedDay} (${weekId})`, 14, 16);
    pdf.setFontSize(10);
    pdf.text(
      `Department: ${deptFilter} | Employees Listed: ${filteredReports.length}`,
      14,
      23
    );

    const rows = filteredReports.map((rep) => {
      const log = rep.days?.[selectedDay] || {};
      return [
        rep.userId || '-',
        rep.userName || '-',
        rep.department || '-',
        log.status || 'Not Logged',
        log.hours ? `${log.hours} hrs` : '0 hrs',
        log.tasks?.trim() || '—',
        log.blockers?.trim() || 'None',
      ];
    });

    autoTable(pdf, {
      startY: 28,
      head: [['ID', 'Employee', 'Department', 'Status', 'Hours', `${selectedDay} Tasks`, 'Blockers']],
      body: rows.length ? rows : [['-', '-', '-', '-', '-', 'No records found', '-']],
      styles: { fontSize: 9, cellPadding: 3, overflow: 'linebreak' },
      columnStyles: {
        5: { cellWidth: 95 },
        6: { cellWidth: 45 },
      },
      headStyles: { fillColor: [37, 99, 235] },
    });

    pdf.save(`Bulk_Daily_Report_${selectedDay}_${weekId}.pdf`);
  };

  const exportWeeklyBulkPDF = () => {
    const pdf = new jsPDF('landscape');
    pdf.setFontSize(16);
    pdf.text(`Master Weekly Team Report — ${weekId}`, 14, 16);
    pdf.setFontSize(10);
    pdf.text(
      `Department: ${deptFilter} | Total Staff: ${dashboardStats.totalStaff} | Total Hours: ${dashboardStats.totalHours} hrs`,
      14,
      23
    );

    const rows = [];
    filteredReports.forEach((rep) => {
      DAYS.forEach((day) => {
        const log = rep.days?.[day];
        if (log && (log.tasks?.trim() || parseFloat(log.hours) > 0 || log.blockers?.trim())) {
          rows.push([
            `${rep.userName} (${rep.userId})`,
            rep.department,
            day,
            log.status || '-',
            log.hours ? `${log.hours}h` : '0h',
            log.tasks?.trim() || '—',
            log.blockers?.trim() || 'None',
          ]);
        }
      });
    });

    autoTable(pdf, {
      startY: 28,
      head: [['Employee (ID)', 'Department', 'Day', 'Status', 'Hrs', 'Completed Tasks', 'Blockers']],
      body: rows.length ? rows : [['-', '-', '-', '-', '-', 'No weekly logs recorded yet', '-']],
      styles: { fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak' },
      columnStyles: {
        0: { cellWidth: 42 },
        5: { cellWidth: 105 },
        6: { cellWidth: 40 },
      },
      headStyles: { fillColor: [15, 23, 42] },
    });

    pdf.save(`Master_Weekly_Report_${weekId}.pdf`);
  };

  const currentEntry = reportData[selectedDay] || {
    tasks: '',
    hours: '',
    blockers: '',
    status: 'In Progress',
  };

  const myWeeklyHours = DAYS.reduce((sum, d) => sum + (parseFloat(reportData[d]?.hours) || 0), 0);

  return (
    <div className="container">
      <header className="header">
        <div>
          <h1>Enterprise Daily-to-Weekly Portal</h1>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '4px' }}>
            <span className="badge">Cloud: {syncStatus}</span>
            <span className="badge">My Week Total: {myWeeklyHours} hrs</span>
          </div>
        </div>

        <div className="nav-switch">
          <button
            className={`tab ${viewMode === 'employee' ? 'active' : ''}`}
            onClick={() => setViewMode('employee')}
          >
            My Daily Log
          </button>
          <button
            className={`tab ${viewMode === 'dashboard' ? 'active' : ''}`}
            onClick={() => setViewMode('dashboard')}
          >
            Team Dashboard ({allReports.length})
          </button>
        </div>
      </header>

      <div className="meta-row" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
        <input
          type="text"
          placeholder="Employee ID (e.g. EMP101)"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
        />
        <input
          type="text"
          placeholder="Full Name"
          value={userName}
          onChange={(e) => setUserName(e.target.value)}
        />
        <select value={department} onChange={(e) => setDepartment(e.target.value)}>
          <option value="Operations">Operations</option>
          <option value="Sales">Agri Labour</option>
          <option value="Accounts">Tractor Operator</option>
          <option value="Engineering">Agri Supervisor</option>
          <option value="Back Office">Supervisor</option>
        </select>
        <input type="week" value={weekId} onChange={(e) => setWeekId(e.target.value)} />
      </div>

      {viewMode === 'employee' ? (
        <>
          <div className="tabs">
            {DAYS.map((day) => {
              const hasData = reportData[day]?.tasks?.trim().length > 0;
              return (
                <button
                  key={day}
                  className={`tab ${selectedDay === day ? 'active' : ''} ${hasData ? 'filled' : ''}`}
                  onClick={() => setSelectedDay(day)}
                >
                  {day} {hasData && '✓'}
                </button>
              );
            })}
          </div>

          <section className="card">
            <div className="summary-header">
              <h2>
                {selectedDay} Entry ({weekId})
              </h2>
              <button className="btn-primary" onClick={handleSaveToCloud}>
                Save {selectedDay} to Cloud
              </button>
            </div>

            <div className="row">
              <div className="field">
                <label>Status</label>
                <select
                  value={currentEntry.status}
                  onChange={(e) => handleFieldChange('status', e.target.value)}
                >
                  <option value="In Progress">In Progress</option>
                  <option value="Completed">Completed</option>
                  <option value="Blocked">Blocked</option>
                  <option value="Leave / Off">Leave / Off</option>
                </select>
              </div>

              <div className="field">
                <label>Hours Worked</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="24"
                  placeholder="e.g. 8"
                  value={currentEntry.hours}
                  onChange={(e) => handleFieldChange('hours', e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label>Tasks Completed</label>
              <textarea
                rows="4"
                placeholder={`Log your completed tasks for ${selectedDay}...`}
                value={currentEntry.tasks}
                onChange={(e) => handleFieldChange('tasks', e.target.value)}
              />
            </div>

            <div className="field">
              <label>Blockers / Escalations</label>
              <input
                type="text"
                placeholder="Any roadblocks or dependencies? (Leave blank if none)"
                value={currentEntry.blockers}
                onChange={(e) => handleFieldChange('blockers', e.target.value)}
              />
            </div>
          </section>
        </>
      ) : (
        <section className="card">
          <div className="summary-header" style={{ flexWrap: 'wrap', gap: '10px' }}>
            <h2>Team Reports — {weekId}</h2>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                value={selectedDay}
                onChange={(e) => setSelectedDay(e.target.value)}
                style={{ width: 'auto', padding: '8px 12px' }}
              >
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <button className="btn-primary" onClick={exportDailyBulkPDF}>
                Download {selectedDay} PDF
              </button>
              <button
                className="btn-primary"
                style={{ background: '#0f172a' }}
                onClick={exportWeeklyBulkPDF}
              >
                Download Full Week PDF
              </button>
              <button
                className="btn-primary"
                style={{ background: '#059669' }}
                onClick={exportTeamCSV}
              >
                Export CSV
              </button>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: '12px',
              marginBottom: '16px',
            }}
          >
            <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Active Employees</div>
              <strong style={{ fontSize: '1.25rem' }}>{dashboardStats.totalStaff}</strong>
            </div>
            <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Total Logged Hours</div>
              <strong style={{ fontSize: '1.25rem' }}>{dashboardStats.totalHours} hrs</strong>
            </div>
            <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Staff With Blockers</div>
              <strong style={{ fontSize: '1.25rem', color: dashboardStats.activeBlockers ? '#dc2626' : '#0f172a' }}>
                {dashboardStats.activeBlockers}
              </strong>
            </div>
          </div>

          <div className="row" style={{ marginBottom: '16px' }}>
            <input
              type="text"
              placeholder="Search by employee name or ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
              <option value="All">All Departments</option>
              <option value="Operations">Operations</option>
              <option value="Sales">Sales</option>
              <option value="Accounts">Accounts</option>
              <option value="Engineering">Engineering</option>
              <option value="Back Office">Back Office</option>
            </select>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="team-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Employee</th>
                  <th>Department</th>
                  <th>Total Hrs</th>
                  <th>Days Logged</th>
                  <th>Blockers</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredReports.length === 0 ? (
                  <tr>
                    <td colSpan="7" style={{ textAlign: 'center', padding: '20px' }}>
                      No reports submitted for {weekId} yet.
                    </td>
                  </tr>
                ) : (
                  filteredReports.map((rep) => {
                    const daysLogged = DAYS.filter((d) => rep.days?.[d]?.tasks?.trim()).length;
                    const blockers = DAYS.map((d) => rep.days?.[d]?.blockers)
                      .filter(Boolean)
                      .join('; ');
                    const isExpanded = expandedRowId === rep.id;

                    return (
                      <React.Fragment key={rep.id}>
                        <tr>
                          <td>{rep.userId}</td>
                          <td>
                            <strong>{rep.userName}</strong>
                          </td>
                          <td>{rep.department}</td>
                          <td>{rep.totalHours || 0} hrs</td>
                          <td>{daysLogged} / 7 days</td>
                          <td style={{ color: blockers ? '#dc2626' : '#64748b' }}>
                            {blockers || 'None'}
                          </td>
                          <td>
                            <button
                              className="tab"
                              style={{ padding: '4px 10px', fontSize: '0.8rem' }}
                              onClick={() => setExpandedRowId(isExpanded ? null : rep.id)}
                            >
                              {isExpanded ? 'Hide' : 'View Week'}
                            </button>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr>
                            <td colSpan="7" style={{ background: '#f8fafc', padding: '14px' }}>
                              <div style={{ display: 'grid', gap: '8px' }}>
                                {DAYS.map((day) => {
                                  const dLog = rep.days?.[day];
                                  if (!dLog?.tasks?.trim() && !dLog?.hours && !dLog?.blockers?.trim()) {
                                    return null;
                                  }
                                  return (
                                    <div
                                      key={day}
                                      style={{
                                        background: '#ffffff',
                                        padding: '8px 12px',
                                        borderRadius: '6px',
                                        border: '1px solid #e2e8f0',
                                      }}
                                    >
                                      <strong>
                                        {day} ({dLog.status} • {dLog.hours || 0} hrs):
                                      </strong>{' '}
                                      {dLog.tasks || 'No tasks listed'}
                                      {dLog.blockers && (
                                        <div style={{ color: '#dc2626', fontSize: '0.85rem' }}>
                                          Blocker: {dLog.blockers}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

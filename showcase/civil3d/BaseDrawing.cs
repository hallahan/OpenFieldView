// Makes a Civil 3D drawing from a plain list of what is in it: a surface from
// its points, an alignment from its corners and curve radius, COGO points,
// and the linework and lettering around them. The showcase uses it for the
// design drawings a crew is handed, so that what the site opens in them is
// Civil 3D's own work. make.mjs beside this file compiles it and runs it in
// Civil 3D's console, which shows no window.
//
// The list (OFVBASE's one question is its path), one thing to a line:
//   SCALE 50                               1 in. = 50 ft
//   CRS CA83-IVF
//   TITLE text                             goes in the drawing's properties
//   LAYER name color linetype
//   SURFACE name style                     then V x y z for each point of it
//   ALIGNMENT name style labels station radius x1 y1 x2 y2 x3 y3
//   POINT number x y z description
//   PLINE layer closed(0/1) x y x y ...
//   TEXT layer x y height degrees text
// Fields are separated by tabs; coordinates are in the drawing's feet.
//
// Written for the C# 5 compiler that comes with Windows.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using Autodesk.AutoCAD.ApplicationServices.Core;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.EditorInput;
using Autodesk.AutoCAD.Geometry;
using Autodesk.AutoCAD.Runtime;
using Autodesk.Civil;
using Autodesk.Civil.ApplicationServices;
using Autodesk.Civil.DatabaseServices;
using Autodesk.Civil.DatabaseServices.Styles;

[assembly: CommandClass(typeof(BaseDrawing))]

public class BaseDrawing {
  static double N(string s) { return double.Parse(s, CultureInfo.InvariantCulture); }

  [CommandMethod("OFVBASE")]
  public void Run() {
    var doc = Application.DocumentManager.MdiActiveDocument;
    var ed = doc.Editor;
    var db = doc.Database;
    var civil = CivilApplication.ActiveDocument;
    var ask = new PromptStringOptions("\nThe list: ");
    ask.AllowSpaces = true;
    string path = ed.GetString(ask).StringResult.Trim().Trim('"');
    string title = "";
    var rows = new List<string[]>();
    foreach (string line in File.ReadAllLines(path)) if (line.Length > 0) rows.Add(line.Split('\t'));

    using (var tr = db.TransactionManager.StartTransaction()) {
      var zone = civil.Settings.DrawingSettings.UnitZoneSettings;
      foreach (var r in rows) {
        if (r[0] == "SCALE") zone.DrawingScale = N(r[1]);
        if (r[0] == "CRS") zone.CoordinateSystemCode = r[1];
        if (r[0] == "TITLE") title = r[1];
      }
      var layers = (LayerTable)tr.GetObject(db.LayerTableId, OpenMode.ForWrite);
      var types = (LinetypeTable)tr.GetObject(db.LinetypeTableId, OpenMode.ForRead);
      var space = (BlockTableRecord)tr.GetObject(SymbolUtilityServices.GetBlockModelSpaceId(db), OpenMode.ForWrite);

      TinSurface surface = null;
      var vertices = new Point3dCollection();
      foreach (var r in rows) {
        switch (r[0]) {
          case "LAYER": {
            if (layers.Has(r[1])) break;
            if (!types.Has(r[3])) db.LoadLineTypeFile(r[3], "acad.lin");
            var layer = new LayerTableRecord();
            layer.Name = r[1];
            layer.Color = Autodesk.AutoCAD.Colors.Color.FromColorIndex(Autodesk.AutoCAD.Colors.ColorMethod.ByAci, short.Parse(r[2]));
            layer.LinetypeObjectId = types[r[3]];
            layers.Add(layer);
            tr.AddNewlyCreatedDBObject(layer, true);
            break;
          }
          case "SURFACE": {
            surface = (TinSurface)tr.GetObject(TinSurface.Create(db, r[1]), OpenMode.ForWrite);
            surface.StyleId = Style(ed, tr, civil.Styles.SurfaceStyles, r[2]);
            break;
          }
          case "V":
            vertices.Add(new Point3d(N(r[1]), N(r[2]), N(r[3])));
            break;
          case "ALIGNMENT": {
            Style(ed, tr, civil.Styles.AlignmentStyles, r[2]);
            Style(ed, tr, civil.Styles.LabelSetStyles.AlignmentLabelSetStyles, r[3]);
            var line = (Alignment)tr.GetObject(Alignment.Create(civil, r[1], "", "C-ROAD-CNTR", r[2], r[3]), OpenMode.ForWrite);
            var a = new Point3d(N(r[6]), N(r[7]), 0);
            var b = new Point3d(N(r[8]), N(r[9]), 0);
            var c = new Point3d(N(r[10]), N(r[11]), 0);
            var first = line.Entities.AddFixedLine(a, b);
            var second = line.Entities.AddFixedLine(b, c);
            line.Entities.AddFreeCurve(first.EntityId, second.EntityId, N(r[5]), CurveParamType.Radius, false, CurveType.Compound);
            line.ReferencePointStation = N(r[4]);
            ed.WriteMessage("\nalignment " + r[1] + " " + line.StartingStation.ToString("F2") + " to " + line.EndingStation.ToString("F2"));
            break;
          }
          case "POINT": {
            var id = civil.CogoPoints.Add(new Point3d(N(r[2]), N(r[3]), N(r[4])), false);
            var p = (CogoPoint)tr.GetObject(id, OpenMode.ForWrite);
            p.PointNumber = uint.Parse(r[1]);
            p.RawDescription = r[5];
            break;
          }
          case "PLINE": {
            var pl = new Polyline();
            for (int i = 3, k = 0; i + 1 < r.Length; i += 2, k++) pl.AddVertexAt(k, new Point2d(N(r[i]), N(r[i + 1])), 0, 0, 0);
            pl.Closed = r[2] == "1";
            pl.Layer = r[1];
            space.AppendEntity(pl);
            tr.AddNewlyCreatedDBObject(pl, true);
            break;
          }
          case "TEXT": {
            var t = new DBText();
            t.Layer = r[1];
            t.Position = new Point3d(N(r[2]), N(r[3]), 0);
            t.Height = N(r[4]);
            t.Rotation = N(r[5]) * Math.PI / 180;
            t.TextString = r[6];
            space.AppendEntity(t);
            tr.AddNewlyCreatedDBObject(t, true);
            break;
          }
        }
      }
      if (surface != null) {
        surface.AddVertices(vertices);
        ed.WriteMessage("\nsurface of " + vertices.Count + " points");
      }
      tr.Commit();
    }

    // Who made the drawing is the showcase, not whoever is signed in to this computer.
    var info = new DatabaseSummaryInfoBuilder(db.SummaryInfo);
    info.Title = title;
    info.Author = "OpenFieldView showcase";
    info.LastSavedBy = "OpenFieldView showcase";
    db.SummaryInfo = info.ToDatabaseSummaryInfo();
    ed.WriteMessage("\nOFVBASE done\n");
  }

  /** A style by its name, or a stop that lists the names there are. */
  static ObjectId Style(Editor ed, Transaction tr, StyleCollectionBase styles, string name) {
    var there = new List<string>();
    foreach (ObjectId id in styles) {
      var s = (StyleBase)tr.GetObject(id, OpenMode.ForRead);
      if (s.Name == name) return id;
      there.Add(s.Name);
    }
    throw new System.Exception("No style " + name + ". There are: " + string.Join("; ", there));
  }
}

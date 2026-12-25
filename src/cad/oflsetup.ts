// OFLSETUP, the AutoLISP routine that makes OpenFeatureLibrary's Civil 3D
// styles in a drawing. It is kept here as it was run in Civil 3D 2027: it
// reaches Civil 3D through its COM interface, which is the only way to write
// a point style, a description key or a figure style without Autodesk's
// software development kit. It reads the codes from `ofl:codes`, which
// src/cad/civil3d.ts writes in front of it.
//
// What Civil 3D 2027 showed while it was written (Seen):
// - A point style's MarkerSize, with MarkerSizeType 0, is the size on paper
//   in drawing units, and a block is scaled so that its HEIGHT is that size.
// - PointStyles.Item("name") and FigureStyles.Item("name") fail with "Type
//   mismatch", so the collections are walked.
// - vlax-put with :vlax-false writes true; vlax-put-property is right.
// - Description keys match the first word of the raw description, with the
//   case as typed, and the most specific key wins whatever the order. In a
//   key, # is one digit and * is anything, so FNC#* takes FNC1 and FNC12 and
//   leaves FNCX alone.
// - In a key's format, $+ is the raw description after the code with one
//   space dropped: "Name $+" gives "Name FOUND BRASS", and "Name " with its
//   space where nothing follows the code; "Name$+" loses the trailing space
//   and the space between the words too. No format is right in both cases.
// - Key sets are searched in the drawing's search order, which COM does not
//   reach: in Civil 3D's stock template its own key TR* takes TRD first.
// - Without the library's blocks in the drawing a point style keeps no
//   symbol ("handle is invalid"), so OFLSETUP stops before making anything.
//   INSERT of the template brings the layers with their colors, the
//   linetypes and the blocks into another drawing.
// - A drawing begun from the template .dwt and saved by Civil 3D has no
//   "Trusted DWG" entry in its AcDb:AppInfo, so "Foreign DWG File" shows
//   each time it is opened, and saving it again does not add one. A
//   template that Civil 3D saved from the .dxf, and a drawing the .dwt was
//   INSERTed into, have the entry.

export const OFLSETUP = String.raw`;; ---------------------------------------------------------------------------
;; OFLSETUP: make the library's Civil 3D styles in the current drawing.
;; Running it again changes nothing that is already right.
;; ---------------------------------------------------------------------------

(setq ofl:keyset-name "OpenFeatureLibrary")
(setq ofl:line-style-name "OFL Line point")
(setq ofl:line-marker-in 0.05)
;; What a point's full description has after its code's name. " $+" is the words typed after the
;; code in the field, so "CP FOUND BRASS" reads "Control point FOUND BRASS"; where no words follow,
;; Civil 3D keeps the space. Make this "" to have the name alone.
(setq ofl:after-name " $+")
(setq ofl:com-versions '("13.9" "13.8" "13.7" "13.6" "13.5" "13.4" "13.3"))

(defun ofl:warn (msg)
  (setq ofl:warnings (cons msg ofl:warnings))
  (princ (strcat "\nOFLSETUP: " msg)))

(defun ofl:app (progid / app)
  (foreach v ofl:com-versions
    (if (null app)
      (progn
        (setq app (vl-catch-all-apply 'vla-getinterfaceobject (list (vlax-get-acad-object) (strcat progid "." v))))
        (if (vl-catch-all-error-p app) (setq app nil)))))
  app)

(defun ofl:same (a b)
  (cond
    ((and (numberp a) (numberp b)) (equal (float a) (float b) 1e-9))
    ((and (= (type a) 'VLA-OBJECT) (= (type b) 'VLA-OBJECT))
     (= (vlax-get-property a 'Name) (vlax-get-property b 'Name)))
    (T (equal a b))))

(defun ofl:put (obj prop new / old r)
  (setq old (vl-catch-all-apply 'vlax-get-property (list obj prop)))
  (if (vl-catch-all-error-p old) (setq old nil))
  (if (= (type old) 'VARIANT) (setq old (vlax-variant-value old)))
  (if (not (ofl:same old new))
    (progn
      (setq r (vl-catch-all-apply 'vlax-put-property (list obj prop new)))
      (if (vl-catch-all-error-p r)
        (ofl:warn (strcat "could not set " (vl-princ-to-string prop) ": " (vl-catch-all-error-message r)))
        (setq ofl:changed (1+ ofl:changed))))))

(defun ofl:index (coll / l)
  (vlax-for o coll (setq l (cons (cons (strcase (vlax-get-property o 'Name)) o) l)))
  l)

(defun ofl:lookup (idx name) (cdr (assoc (strcase name) idx)))

(defun ofl:get-or-add (coll idxsym name / o)
  (setq o (ofl:lookup (eval idxsym) name))
  (if (null o)
    (progn
      (setq o (vlax-invoke-method coll 'Add name))
      (set idxsym (cons (cons (strcase name) o) (eval idxsym)))
      (setq ofl:created (1+ ofl:created))))
  o)

(defun ofl:nice (name / s)
  (setq s (if (= (strcase (substr name 1 4)) "OFL_") (substr name 5) name))
  (setq s (vl-string-translate "_" " " s))
  (strcat (substr s 1 1) (strcase (substr s 2) T)))

(defun ofl:unit-factor (ldoc / u)
  (setq u (vl-catch-all-apply
            '(lambda ()
               (vlax-get-property
                 (vlax-get-property (vlax-get-property (vlax-get-property ldoc 'Settings) 'DrawingSettings) 'UnitZoneSettings)
                 'DrawingUnits))))
  (cond ((= u 2) 0.0254) ((= u 3) 25.4) (T (/ 1.0 12.0))))

(defun ofl:block-size (bname / blk lox loy hix hiy mn mx r)
  (setq blk (vl-catch-all-apply 'vla-item (list (vla-get-blocks (vla-get-activedocument (vlax-get-acad-object))) bname)))
  (if (not (vl-catch-all-error-p blk))
    (progn
      (vlax-for e blk
        (setq r (vl-catch-all-apply 'vla-getboundingbox (list e 'mn 'mx)))
        (if (not (vl-catch-all-error-p r))
          (progn
            (setq mn (vlax-safearray->list mn) mx (vlax-safearray->list mx))
            (setq lox (if lox (min lox (car mn)) (car mn))
                  loy (if loy (min loy (cadr mn)) (cadr mn))
                  hix (if hix (max hix (car mx)) (car mx))
                  hiy (if hiy (max hiy (cadr mx)) (cadr mx))))))
      (if (and loy hiy (> hiy loy)) (list (- hix lox) (- hiy loy))))))

(defun ofl:ensure-layer (name)
  (if (and (/= name "") (null (tblsearch "LAYER" name)))
    (progn
      (vla-add (vla-get-layers (vla-get-activedocument (vlax-get-acad-object))) name)
      (setq ofl:created (1+ ofl:created))
      (ofl:warn (strcat "made missing layer " name)))))

(defun ofl:ensure-linetype (lt)
  (cond
    ((member (strcase lt) '("" "CONTINUOUS" "BYLAYER" "BYBLOCK")) (if (= lt "") "Continuous" lt))
    ((tblsearch "LTYPE" lt) lt)
    (T
     (vl-catch-all-apply 'vla-load (list (vla-get-linetypes (vla-get-activedocument (vlax-get-acad-object))) lt "OpenFeatureLibrary.lin"))
     (if (tblsearch "LTYPE" lt)
       (progn (setq ofl:created (1+ ofl:created)) lt)
       (progn (ofl:warn (strcat "linetype " lt " is not in the drawing or OpenFeatureLibrary.lin; its figure style uses Continuous")) "Continuous")))))

(defun ofl:style-components (st)
  (foreach view '(MarkerDisplayStylePlan MarkerDisplayStyleModel LabelDisplayStylePlan LabelDisplayStyleModel)
    (ofl:put (vlax-get-property st view) 'Layer "0")))

(defun ofl:point-style-specs (/ pairs specs n)
  (foreach c ofl:codes
    (if (and (= (nth 2 c) "point") (/= (nth 4 c) "") (not (member (list (nth 4 c) (nth 5 c)) pairs)))
      (setq pairs (cons (list (nth 4 c) (nth 5 c)) pairs))))
  (foreach p (reverse pairs)
    (setq n (length (vl-remove-if-not '(lambda (x) (= (car x) (car p))) pairs)))
    (setq specs (cons (list (car p) (cadr p)
                            (if (> n 1)
                              (strcat "OFL " (ofl:nice (car p)) " " (rtos (cadr p) 2 2) " in")
                              (strcat "OFL " (ofl:nice (car p)))))
                      specs)))
  (reverse specs))

(defun ofl:point-styles (ldoc uf / styles specs st size out)
  (setq styles (vlax-get-property ldoc 'PointStyles))
  (setq ofl:sidx (ofl:index styles))
  (foreach s (ofl:point-style-specs)
    (setq st (ofl:get-or-add styles 'ofl:sidx (caddr s)))
    (setq size (ofl:block-size (car s)))
    (if (null size) (ofl:warn (strcat "block " (car s) " is not in the drawing")))
    (ofl:put st 'Description (strcat "OpenFeatureLibrary symbol " (car s) ", " (rtos (cadr s) 2 2) " in on paper"))
    (ofl:put st 'MarkerType 2)
    (ofl:put st 'MarkerSymbolName (car s))
    (ofl:put st 'MarkerSizeType 0)
    (ofl:put st 'MarkerSize (* (cadr s) (if size (cadr size) 1.0) uf))
    (ofl:put st 'OrientationReference 1)
    (ofl:put st 'MarkerRotationAngle 0.0)
    (ofl:style-components st)
    (setq out (cons (cons (list (car s) (cadr s)) st) out)))
  (setq st (ofl:get-or-add styles 'ofl:sidx ofl:line-style-name))
  (ofl:put st 'Description "OpenFeatureLibrary shot on a line or area")
  (ofl:put st 'MarkerType 1)
  (ofl:put st 'CustomMarkerStyle 3)
  (ofl:put st 'CustomMarkerSuperimposeStyle 0)
  (ofl:put st 'MarkerSizeType 0)
  (ofl:put st 'MarkerSize (* ofl:line-marker-in uf))
  (ofl:put st 'OrientationReference 1)
  (ofl:style-components st)
  (cons (cons "line" st) out))

(defun ofl:key (ks pattern style layer fmt / k)
  (setq k (ofl:get-or-add ks 'ofl:kidx pattern))
  (ofl:put k 'Format fmt)
  (ofl:put k 'PointStyle style)
  (ofl:put k 'OverridePointStyle :vlax-true)
  (ofl:put k 'OverridePointLabelStyle :vlax-false)
  (ofl:put k 'Layer layer)
  (ofl:put k 'OverrideLayer :vlax-true)
  k)

;; A point's full description is its code's name and ofl:after-name. A shot on a line keeps what
;; was typed ($*).
(defun ofl:keys (ldoc styles / sets ks)
  (setq sets (vlax-get-property ldoc 'PointDescriptionKeySets))
  (setq ofl:ksidx (ofl:index sets))
  (setq ks (ofl:get-or-add sets 'ofl:ksidx ofl:keyset-name))
  (ofl:put ks 'Description "Codes of the OpenFeatureLibrary")
  (setq ofl:kidx (ofl:index ks))
  (foreach c ofl:codes
    (if (= (nth 2 c) "point")
      (ofl:key ks (car c) (cdr (assoc (list (nth 4 c) (nth 5 c)) styles)) (nth 3 c) (strcat (cadr c) ofl:after-name))
      (progn
        (ofl:key ks (car c) (cdr (assoc "line" styles)) (nth 3 c) "$*")
        (ofl:key ks (strcat (car c) "#*") (cdr (assoc "line" styles)) (nth 3 c) "$*")))))

;; Points that match no key, and the labels of all points, take the _All Points group's styles.
;; A drawing from OpenFeatureLibrary.dwt starts with none there, so give it Civil 3D's Standard ones.
(defun ofl:all-points (ldoc / g st ls cur)
  (vlax-for o (vlax-get-property ldoc 'PointGroups)
    (if (= (strcase (vlax-get-property o 'Name)) "_ALL POINTS") (setq g o)))
  (setq st (ofl:lookup ofl:sidx "Standard"))
  (vlax-for o (vlax-get-property ldoc 'PointLabelStyles)
    (if (= (strcase (vlax-get-property o 'Name)) "STANDARD") (setq ls o)))
  (if g
    (foreach p (list (cons 'PointStyle st) (cons 'PointLabelStyle ls))
      (setq cur (vl-catch-all-apply 'vlax-get-property (list g (car p))))
      (if (and (cdr p) (or (vl-catch-all-error-p cur) (null cur)))
        (ofl:put g (car p) (cdr p))))))

(defun ofl:figure-styles (/ sapp sdoc fstyles fs lts lt name ds)
  (setq sapp (ofl:app "AeccXUiSurvey.AeccSurveyApplication"))
  (if (null sapp)
    (ofl:warn "the Civil 3D survey COM object is not there, so no figure styles were made")
    (progn
      (setq sdoc (vlax-get-property sapp 'ActiveDocument))
      (setq fstyles (vlax-get-property sdoc 'FigureStyles))
      (setq ofl:fidx (ofl:index fstyles))
      (foreach c ofl:codes
        (if (and (/= (nth 2 c) "point") (not (assoc (nth 6 c) lts)))
          (setq lts (cons (cons (nth 6 c) (nth 7 c)) lts))))
      (foreach p (reverse lts)
        (setq lt (ofl:ensure-linetype (car p)))
        (setq name (strcat "OFL " (ofl:nice (car p))))
        (setq fs (ofl:get-or-add fstyles 'ofl:fidx name))
        (ofl:put fs 'Description (strcat "OpenFeatureLibrary linetype " (car p)))
        (foreach view '(FigureLinesDisplayStylePlan FigureLinesDisplayStyleModel)
          (setq ds (vlax-get-property fs view))
          (ofl:put ds 'Layer "0")
          (ofl:put ds 'Color 256)
          (ofl:put ds 'Linetype lt)
          (ofl:put ds 'LinetypeScale (cdr p)))))))

;; The point styles draw the library's symbol blocks, which have to be in the drawing already:
;; a style made without its block has no symbol, and a layer made here has no color.
(defun ofl:missing-blocks (/ n)
  (setq n 0)
  (foreach s (ofl:point-style-specs)
    (if (null (tblsearch "BLOCK" (car s))) (setq n (1+ n))))
  n)

(defun ofl:setup (/ land missing ldoc uf styles)
  (setq land (ofl:app "AeccXUiLand.AeccApplication"))
  (setq missing (ofl:missing-blocks))
  (cond
    ((null land)
     (ofl:warn "this is not Civil 3D (no AeccXUiLand.AeccApplication), so nothing was made"))
    ((> missing 0)
     (ofl:warn (strcat (itoa missing) " of the library's symbol blocks are not in this drawing, so nothing was made."
                       " Start from OpenFeatureLibrary.dwt, or INSERT that file into this drawing and erase the insert, then run OFLSETUP again.")))
    (T
     (setq ldoc (vlax-get-property land 'ActiveDocument))
     (setq uf (ofl:unit-factor ldoc))
     (foreach c ofl:codes (ofl:ensure-layer (nth 3 c)))
     (setq styles (ofl:point-styles ldoc uf))
     (ofl:keys ldoc styles)
     (ofl:all-points ldoc)
     (ofl:figure-styles))))

(defun c:OFLSETUP (/ doc r)
  (setq ofl:created 0 ofl:changed 0 ofl:warnings nil)
  (setq doc (vla-get-activedocument (vlax-get-acad-object)))
  (vla-startundomark doc)
  (setq r (vl-catch-all-apply 'ofl:setup))
  (vla-endundomark doc)
  (if (vl-catch-all-error-p r) (ofl:warn (strcat "stopped: " (vl-catch-all-error-message r))))
  (princ (strcat "\nOFLSETUP: made " (itoa ofl:created) ", changed " (itoa ofl:changed)
                 " settings, " (itoa (length ofl:warnings)) (if (= (length ofl:warnings) 1) " warning." " warnings.")))
  (princ))

(princ "\nOpenFeatureLibrary loaded. Type OFLSETUP to make its styles and description keys.")
(princ)
`;
